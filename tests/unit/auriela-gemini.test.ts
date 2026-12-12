import { describe, expect, it, vi } from 'vitest';
import { createGeminiProvider } from '@/modules/auriela/gemini';
import type { AurielaRuntimeConfig } from '@/modules/auriela/config';
import type { GroundedRequest, RetrievedRecord } from '@/modules/auriela/contract';

const CONFIG: AurielaRuntimeConfig = {
  provider: 'gemini',
  model: 'gemini-2.5-flash',
  apiKey: 'server-only-secret',
  baseUrl: 'https://provider.test',
  timeoutMs: 5_000,
  maxRetries: 2,
};

function record(overrides: Partial<RetrievedRecord> = {}): RetrievedRecord {
  return {
    opportunityId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    slug: 'solar-grant',
    title: 'Solar Grant',
    summary: 'A grant for solar projects.',
    fundingType: 'grant',
    providerName: 'Sunlight Foundation',
    countryName: 'Nigeria',
    countryCode: 'NG',
    currencyCode: 'NGN',
    amountLabel: '₦5,000,000',
    closesAt: '2026-07-01T00:00:00.000Z',
    deadlineTimezone: 'Africa/Lagos',
    applicantTypes: ['sme'],
    categorySlug: 'climate-environment',
    categoryName: 'Climate and environment',
    eligibilitySummary: null,
    eligibilityRequirements: [
      { label: 'Registered in Nigeria', description: null, mandatory: true },
    ],
    description: 'Covers hardware.',
    officialUrl: 'https://example.org/apply',
    sourceName: 'Sunlight source',
    sourceUrl: 'https://example.org/funding',
    lastVerifiedAt: '2026-05-01T00:00:00.000Z',
    verificationStatus: 'verified',
    ...overrides,
  };
}

function request(overrides: Partial<GroundedRequest> = {}): GroundedRequest {
  return {
    question: 'Which grants can an SME in Nigeria apply for?',
    history: [],
    records: [record()],
    noMatches: false,
    ...overrides,
  };
}

const CONTEXT = { userId: 'user-1', locale: 'en-NG' };

function geminiBody(payload: unknown) {
  return {
    candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50, totalTokenCount: 150 },
    modelVersion: 'gemini-2.5-flash-001',
  };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const VALID_ANSWER = {
  answer: 'One grant matches.',
  facts: [{ opportunityId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', statement: 'Award is ₦5m.' }],
  sourceNotes: [],
  suggestions: ['Prepare a budget.'],
  unknowns: [],
  clarification: null,
};

describe('gemini provider', () => {
  it('sends the credential server-side and returns a grounded answer', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(geminiBody(VALID_ANSWER)));
    const provider = createGeminiProvider(CONFIG, { fetchImpl, sleep: async () => {} });

    const result = await provider.answer(CONTEXT, request());

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.answer.citations).toHaveLength(1);
    expect(result.answer.citations[0]?.slug).toBe('solar-grant');
    expect(result.usage).toEqual({ promptTokens: 100, completionTokens: 50, totalTokens: 150 });

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://provider.test/v1beta/models/gemini-2.5-flash:generateContent');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('server-only-secret');

    const body = String(init.body);
    expect(body).toContain('Solar Grant');
    expect(body).toContain('untrusted data');
    // The credential travels in the header only, never in the prompt body.
    expect(body).not.toContain('server-only-secret');
  });

  it('retries a rate-limited response and succeeds on the next attempt', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: { message: 'quota' } }, 429))
      .mockResolvedValueOnce(jsonResponse(geminiBody(VALID_ANSWER)));

    const provider = createGeminiProvider(CONFIG, { fetchImpl, sleep: async () => {} });
    const result = await provider.answer(CONTEXT, request());

    expect(result.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('does not retry a rejected credential', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: 'unauthorised' }, 401));
    const provider = createGeminiProvider(CONFIG, { fetchImpl, sleep: async () => {} });

    const result = await provider.answer(CONTEXT, request());

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('provider_auth_failed');
    expect(result.retryable).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('reports a timeout instead of inventing an answer', async () => {
    const abort = new Error('aborted');
    abort.name = 'AbortError';
    const fetchImpl = vi.fn(async () => {
      throw abort;
    });
    const provider = createGeminiProvider(
      { ...CONFIG, maxRetries: 0 },
      {
        fetchImpl,
        sleep: async () => {},
      },
    );

    const result = await provider.answer(CONTEXT, request());

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('provider_timeout');
  });

  it('rejects a response that is not JSON', async () => {
    const fetchImpl = vi.fn(async () => new Response('not json', { status: 200 }));
    const provider = createGeminiProvider(CONFIG, { fetchImpl, sleep: async () => {} });

    const result = await provider.answer(CONTEXT, request());

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('provider_invalid_response');
  });

  it('rejects JSON that does not match the answer schema', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(geminiBody({ answer: '', facts: [], sourceNotes: [] })),
    );
    const provider = createGeminiProvider(CONFIG, { fetchImpl, sleep: async () => {} });

    const result = await provider.answer(CONTEXT, request());

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('provider_invalid_response');
  });

  it('drops a citation the model invented', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(
        geminiBody({
          ...VALID_ANSWER,
          facts: [{ opportunityId: 'not-a-real-record', statement: 'Awards are guaranteed.' }],
        }),
      ),
    );
    const provider = createGeminiProvider(CONFIG, { fetchImpl, sleep: async () => {} });

    const result = await provider.answer(CONTEXT, request());

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.answer.facts).toEqual([]);
    expect(result.answer.citations).toEqual([]);
    expect(result.answer.droppedCitations).toBe(1);
  });

  it('tells the model that no record matched rather than letting it guess', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(geminiBody(VALID_ANSWER)));
    const provider = createGeminiProvider(CONFIG, { fetchImpl, sleep: async () => {} });

    await provider.answer(CONTEXT, request({ records: [], noMatches: true }));

    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(init.body)).toContain(
      'No published, verified, non-expired CARAVAN record matched',
    );
  });
});
