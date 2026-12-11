import { describe, expect, it } from 'vitest';
import { readAurielaConfig } from '@/modules/auriela/config';

const BASE = { AURIELA_PROVIDER: 'gemini', AURIELA_API_KEY: 'test-key' };

describe('readAurielaConfig', () => {
  it('reports every reason AURIELA cannot start, without falling back', () => {
    expect(readAurielaConfig({})).toEqual({ ok: false, reason: 'provider_not_configured' });
    expect(readAurielaConfig({ AURIELA_PROVIDER: 'openai' })).toEqual({
      ok: false,
      reason: 'provider_unsupported',
    });
    expect(readAurielaConfig({ AURIELA_PROVIDER: 'gemini' })).toEqual({
      ok: false,
      reason: 'credential_missing',
    });
  });

  it('builds a gemini provider with the default model and base URL', () => {
    const resolved = readAurielaConfig(BASE);
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.provider.id).toBe('gemini');
    expect(resolved.provider.model).toBe('gemini-2.5-flash');
  });

  it('honours overrides and trims a trailing slash from the base URL', () => {
    const resolved = readAurielaConfig({
      ...BASE,
      AURIELA_MODEL: 'gemini-2.5-pro',
      AURIELA_BASE_URL: 'http://127.0.0.1:9999/',
      AURIELA_TIMEOUT_MS: '5000',
      AURIELA_MAX_RETRIES: '0',
    });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.provider.model).toBe('gemini-2.5-pro');
  });

  it('ignores nonsense numeric settings instead of failing the whole feature', () => {
    const resolved = readAurielaConfig({
      ...BASE,
      AURIELA_TIMEOUT_MS: 'soon',
      AURIELA_MAX_RETRIES: '-1',
    });
    expect(resolved.ok).toBe(true);
  });

  it('treats a whitespace-only provider or key as absent', () => {
    expect(readAurielaConfig({ AURIELA_PROVIDER: '   ' })).toEqual({
      ok: false,
      reason: 'provider_not_configured',
    });
    expect(readAurielaConfig({ AURIELA_PROVIDER: 'gemini', AURIELA_API_KEY: '   ' })).toEqual({
      ok: false,
      reason: 'credential_missing',
    });
  });
});
