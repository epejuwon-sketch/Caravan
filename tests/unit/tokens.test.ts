import { describe, expect, it } from 'vitest';
import {
  constantTimeEquals,
  generateOpaqueToken,
  hashToken,
  truncateUserAgent,
} from '@/modules/identity/tokens';

describe('opaque tokens', () => {
  it('generates unpredictable url-safe tokens', () => {
    const tokens = new Set(Array.from({ length: 50 }, () => generateOpaqueToken()));
    expect(tokens.size).toBe(50);
    for (const token of tokens) {
      expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(token.length).toBeGreaterThanOrEqual(42);
    }
  });

  it('hashes tokens deterministically to sha-256 hex', () => {
    const token = generateOpaqueToken();
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(token)).toBe(hashToken(token));
    expect(hashToken(token)).not.toBe(hashToken(`${token}x`));
  });

  it('compares secrets in constant time semantics', () => {
    expect(constantTimeEquals('abcdef', 'abcdef')).toBe(true);
    expect(constantTimeEquals('abcdef', 'abcdeg')).toBe(false);
    expect(constantTimeEquals('short', 'longer-value')).toBe(false);
    expect(constantTimeEquals('', '')).toBe(false);
  });

  it('truncates long user agents and normalises empty ones', () => {
    expect(truncateUserAgent('a'.repeat(500))?.length).toBe(300);
    expect(truncateUserAgent('  ')).toBeNull();
    expect(truncateUserAgent(null)).toBeNull();
    expect(truncateUserAgent('Mozilla/5.0')).toBe('Mozilla/5.0');
  });
});
