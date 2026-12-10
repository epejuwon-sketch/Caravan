import { describe, expect, it } from 'vitest';
import { AURIELA_RULES, getAurielaAvailability } from '@/modules/auriela/contract';

describe('getAurielaAvailability', () => {
  it('reports provider_not_configured when no provider is set', () => {
    expect(getAurielaAvailability({})).toEqual({
      available: false,
      reason: 'provider_not_configured',
    });
  });

  it('stays unavailable when a provider name is set but no implementation exists', () => {
    expect(getAurielaAvailability({ AURIELA_PROVIDER: 'some-provider' })).toEqual({
      available: false,
      reason: 'provider_not_implemented',
    });
  });

  it('ignores blank provider values', () => {
    expect(getAurielaAvailability({ AURIELA_PROVIDER: '   ' })).toEqual({
      available: false,
      reason: 'provider_not_configured',
    });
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
