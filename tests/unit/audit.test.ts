import { describe, expect, it } from 'vitest';
import { sanitizeAuditMetadata } from '@/modules/audit/audit';

describe('sanitizeAuditMetadata', () => {
  it('redacts credential-like keys at any depth', () => {
    const sanitized = sanitizeAuditMetadata({
      email: 'someone@example.org',
      password: 'hunter2',
      nested: { apiKey: 'sk-live-123', token: 'abc', note: 'ok' },
      authorization: 'Bearer xyz',
      cookie: 'session=1',
    });

    expect(sanitized.password).toBe('[redacted]');
    expect(sanitized.authorization).toBe('[redacted]');
    expect(sanitized.cookie).toBe('[redacted]');
    expect(sanitized.nested).toMatchObject({
      apiKey: '[redacted]',
      token: '[redacted]',
      note: 'ok',
    });
    expect(sanitized.email).toBe('someone@example.org');
  });

  it('truncates long strings', () => {
    const sanitized = sanitizeAuditMetadata({ description: 'x'.repeat(700) });
    expect(String(sanitized.description).length).toBeLessThanOrEqual(501);
  });

  it('caps arrays and replaces objects inside arrays', () => {
    const sanitized = sanitizeAuditMetadata({
      ids: Array.from({ length: 30 }, (_, index) => `id-${index}`),
      objects: [{ secret: 'x' }],
    });
    expect(sanitized.ids).toHaveLength(20);
    expect(sanitized.objects).toEqual(['[omitted]']);
  });

  it('keeps primitives and converts dates', () => {
    const sanitized = sanitizeAuditMetadata({
      count: 2,
      enabled: true,
      missing: null,
      at: new Date('2026-01-02T03:04:05Z'),
    });
    expect(sanitized).toEqual({
      count: 2,
      enabled: true,
      missing: null,
      at: '2026-01-02T03:04:05.000Z',
    });
  });

  it('drops values nested beyond the depth limit', () => {
    const sanitized = sanitizeAuditMetadata({ a: { b: { c: { d: { e: 'deep' } } } } });
    expect(JSON.stringify(sanitized)).not.toContain('deep');
  });

  it('returns an empty object for missing metadata', () => {
    expect(sanitizeAuditMetadata(undefined)).toEqual({});
  });
});
