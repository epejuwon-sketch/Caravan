import { z } from 'zod';
import type {
  AurielaProviderFailureCode,
  AurielaProviderResult,
  FundingIntelligenceProvider,
  GroundedRequest,
} from './contract';
import { assembleAnswer, modelAnswerSchema } from './answer';
import { AURIELA_SYSTEM_INSTRUCTION, buildGroundedPrompt } from './prompt';
import type { AurielaRuntimeConfig } from './config';

const geminiEnvelopeSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z.object({
          parts: z.array(z.object({ text: z.string().optional() })).default([]),
        }),
        finishReason: z.string().optional(),
      }),
    )
    .default([]),
  usageMetadata: z
    .object({
      promptTokenCount: z.number().optional(),
      candidatesTokenCount: z.number().optional(),
      totalTokenCount: z.number().optional(),
    })
    .optional(),
  modelVersion: z.string().optional(),
});

/**
 * Gemini's structured-output schema is an OpenAPI subset. It mirrors
 * `modelAnswerSchema`; the Zod parse afterwards is the authority.
 */
const responseSchema = {
  type: 'OBJECT',
  properties: {
    answer: { type: 'STRING' },
    facts: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          opportunityId: { type: 'STRING' },
          statement: { type: 'STRING' },
        },
        required: ['opportunityId', 'statement'],
      },
    },
    sourceNotes: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          opportunityId: { type: 'STRING' },
          statement: { type: 'STRING' },
        },
        required: ['opportunityId', 'statement'],
      },
    },
    suggestions: { type: 'ARRAY', items: { type: 'STRING' } },
    unknowns: { type: 'ARRAY', items: { type: 'STRING' } },
    clarification: { type: 'STRING', nullable: true },
  },
  required: ['answer', 'facts', 'sourceNotes', 'suggestions', 'unknowns'],
} as const;

type FetchLike = typeof fetch;

export type GeminiDeps = {
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
};

const RETRYABLE_STATUS = new Set([408, 425, 500, 502, 503, 504]);

function classifyStatus(status: number): {
  code: AurielaProviderFailureCode;
  retryable: boolean;
} {
  if (status === 401 || status === 403) {
    return { code: 'provider_auth_failed', retryable: false };
  }
  if (status === 429) {
    return { code: 'provider_rate_limited', retryable: true };
  }
  return { code: 'provider_error', retryable: RETRYABLE_STATUS.has(status) };
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function createGeminiProvider(
  config: AurielaRuntimeConfig,
  deps: GeminiDeps = {},
): FundingIntelligenceProvider {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const sleep = deps.sleep ?? defaultSleep;

  async function attempt(
    request: GroundedRequest,
    timeoutMs: number,
  ): Promise<{ kind: 'response'; response: Response } | { kind: 'network'; error: unknown }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchImpl(
        `${config.baseUrl}/v1beta/models/${encodeURIComponent(config.model)}:generateContent`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            // Server-side only. Never logged, never returned to the browser.
            'x-goog-api-key': config.apiKey,
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: AURIELA_SYSTEM_INSTRUCTION }] },
            contents: [
              ...request.history.map((turn) => ({
                role: turn.role === 'assistant' ? 'model' : 'user',
                parts: [{ text: turn.content }],
              })),
              { role: 'user', parts: [{ text: buildGroundedPrompt(request) }] },
            ],
            generationConfig: {
              temperature: 0.2,
              maxOutputTokens: 2_048,
              responseMimeType: 'application/json',
              responseSchema,
            },
          }),
          signal: controller.signal,
          cache: 'no-store',
        },
      );
      return { kind: 'response', response };
    } catch (error) {
      return { kind: 'network', error };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    id: 'gemini',
    model: config.model,

    async answer(context, request): Promise<AurielaProviderResult> {
      const startedAt = Date.now();
      let lastFailure: Extract<AurielaProviderResult, { ok: false }> = {
        ok: false,
        code: 'provider_error',
        message: 'The funding intelligence provider did not respond.',
        retryable: false,
      };

      for (let attemptIndex = 0; attemptIndex <= config.maxRetries; attemptIndex += 1) {
        if (attemptIndex > 0) {
          await sleep(Math.min(300 * 2 ** (attemptIndex - 1), 2_000));
        }

        const outcome = await attempt(request, config.timeoutMs);

        if (outcome.kind === 'network') {
          const aborted = outcome.error instanceof Error && outcome.error.name === 'AbortError';
          lastFailure = {
            ok: false,
            code: aborted ? 'provider_timeout' : 'provider_unavailable',
            message: aborted
              ? 'The funding intelligence provider took too long to answer.'
              : 'The funding intelligence provider could not be reached.',
            retryable: true,
          };
          continue;
        }

        const { response } = outcome;

        if (!response.ok) {
          const classified = classifyStatus(response.status);
          lastFailure = {
            ok: false,
            code: classified.code,
            message:
              classified.code === 'provider_auth_failed'
                ? 'The funding intelligence provider rejected the configured credential.'
                : classified.code === 'provider_rate_limited'
                  ? 'The funding intelligence provider is rate limiting requests right now.'
                  : 'The funding intelligence provider returned an error.',
            retryable: classified.retryable,
          };
          if (classified.retryable && attemptIndex < config.maxRetries) continue;
          return lastFailure;
        }

        let body: unknown;
        try {
          body = await response.json();
        } catch {
          return {
            ok: false,
            code: 'provider_invalid_response',
            message:
              'The funding intelligence provider returned a response that could not be read.',
            retryable: false,
          };
        }

        const envelope = geminiEnvelopeSchema.safeParse(body);
        if (!envelope.success) {
          return {
            ok: false,
            code: 'provider_invalid_response',
            message: 'The funding intelligence provider returned an unexpected response shape.',
            retryable: false,
          };
        }

        const text = envelope.data.candidates
          .flatMap((candidate) => candidate.content.parts)
          .map((part) => part.text ?? '')
          .join('')
          .trim();

        if (!text) {
          return {
            ok: false,
            code: 'provider_invalid_response',
            message: 'The funding intelligence provider returned an empty answer.',
            retryable: false,
          };
        }

        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(text);
        } catch {
          return {
            ok: false,
            code: 'provider_invalid_response',
            message: 'The funding intelligence provider did not return valid JSON.',
            retryable: false,
          };
        }

        const payload = modelAnswerSchema.safeParse(parsedJson);
        if (!payload.success) {
          return {
            ok: false,
            code: 'provider_invalid_response',
            message: 'The funding intelligence provider returned an answer that failed validation.',
            retryable: false,
          };
        }

        const usage: Record<string, number> = {};
        const metadata = envelope.data.usageMetadata;
        if (metadata?.promptTokenCount !== undefined)
          usage.promptTokens = metadata.promptTokenCount;
        if (metadata?.candidatesTokenCount !== undefined) {
          usage.completionTokens = metadata.candidatesTokenCount;
        }
        if (metadata?.totalTokenCount !== undefined) usage.totalTokens = metadata.totalTokenCount;

        return {
          ok: true,
          answer: assembleAnswer(payload.data, request.records),
          model: envelope.data.modelVersion ?? config.model,
          latencyMs: Date.now() - startedAt,
          usage,
        };
      }

      return lastFailure;
    },
  };
}
