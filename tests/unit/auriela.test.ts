import { describe, expect, it } from 'vitest';
import { AURIELA_RULES, getAurielaAvailability } from '@/modules/auriela/contract';

describe('getAurielaAvailability', () => {
  it('reports provider_not_configured when no provider is set', () => {
    expect(getAurielaAvailability({})).toEqual({
      available: false,
      reason: 'provider_not_configured',
    });
  });

  it('reports an unknown provider as unsupported instead of falling back', () => {
    expect(getAurielaAvailability({ AURIELA_PROVIDER: 'some-provider' })).toEqual({
      available: false,
      reason: 'provider_unsupported',
    });
  });

  it('ignores blank provider values', () => {
    expect(getAurielaAvailability({ AURIELA_PROVIDER: '   ' })).toEqual({
      available: false,
      reason: 'provider_not_configured',
    });
  });

  it('reports a supported provider without a credential as credential_missing', () => {
    expect(getAurielaAvailability({ AURIELA_PROVIDER: 'gemini' })).toEqual({
      available: false,
      reason: 'credential_missing',
    });
    expect(getAurielaAvailability({ AURIELA_PROVIDER: 'gemini', AURIELA_API_KEY: '  ' })).toEqual({
      available: false,
      reason: 'credential_missing',
    });
  });

  it('reports the configured provider and model when a credential is present', () => {
    expect(
      getAurielaAvailability({
        AURIELA_PROVIDER: 'Gemini',
        AURIELA_API_KEY: 'test-key',
        AURIELA_MODEL: 'gemini-2.5-pro',
      }),
    ).toEqual({ available: true, provider: 'gemini', model: 'gemini-2.5-pro' });
  });

  it('falls back to the documented default model, not to a provider', () => {
    expect(
      getAurielaAvailability({ AURIELA_PROVIDER: 'gemini', AURIELA_API_KEY: 'test-key' }),
    ).toEqual({ available: true, provider: 'gemini', model: 'gemini-2.5-flash' });
  });
});

describe('AURIELA rules', () => {
  it('forbids guaranteeing funding and inventing requirements', () => {
    const rules = AURIELA_RULES.join(' ').toLowerCase();
    expect(rules).toContain('never guarantee');
    expect(rules).toContain('never invent');
    expect(rules).toContain('explicit user authorisation');
    expect(rules).toContain('verified platform facts');
  });
});
