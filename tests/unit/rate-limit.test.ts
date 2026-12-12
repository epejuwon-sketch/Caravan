import { describe, expect, it } from 'vitest';
import { RATE_LIMITS, buildRateLimitKey, retryAfterMessage } from '@/modules/identity/rate-limit';

describe('rate limit configuration', () => {
  it('keeps every limit finite and positive', () => {
    for (const rule of Object.values(RATE_LIMITS)) {
      expect(rule.limit).toBeGreaterThan(0);
      expect(rule.windowMs).toBeGreaterThan(0);
      expect(rule.name).toMatch(/^[a-z]+\.[a-z_.]+$/);
    }
  });

  it('namespaces keys by rule and normalises identifiers', () => {
    expect(buildRateLimitKey(RATE_LIMITS.signInByEmail, '  Ada@Example.COM ')).toBe(
      'auth.sign_in.email:ada@example.com',
    );
    expect(buildRateLimitKey(RATE_LIMITS.register, 'a'.repeat(400)).length).toBeLessThanOrEqual(
      'auth.register:'.length + 160,
    );
  });

  it('produces a human retry message', () => {
    expect(
      retryAfterMessage({ allowed: false, limit: 5, remaining: 0, retryAfterSeconds: 30 }),
    ).toMatch(/1 minute/);
    expect(
      retryAfterMessage({ allowed: false, limit: 5, remaining: 0, retryAfterSeconds: 600 }),
    ).toMatch(/10 minutes/);
  });
});
