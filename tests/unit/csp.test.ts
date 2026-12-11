import { describe, expect, it } from 'vitest';
import { buildContentSecurityPolicy, createNonce } from '@/modules/security/csp';

describe('content security policy', () => {
  it('issues a unique, URL-safe nonce', () => {
    const a = createNonce();
    const b = createNonce();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]{16,}$/);
  });

  it('uses the nonce and forbids inline scripts in production', () => {
    const policy = buildContentSecurityPolicy({ nonce: 'abc123', development: false });
    const scriptSrc = policy
      .split(';')
      .map((directive) => directive.trim())
      .find((directive) => directive.startsWith('script-src'));

    expect(scriptSrc).toBe("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(scriptSrc).not.toContain('unsafe-inline');
    expect(scriptSrc).not.toContain('unsafe-eval');
  });

  it('locks down the remaining directives', () => {
    const policy = buildContentSecurityPolicy({ nonce: 'abc123', development: false });
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("base-uri 'self'");
    expect(policy).toContain("form-action 'self'");
    expect(policy).toContain("connect-src 'self'");
    expect(policy).toContain('upgrade-insecure-requests');
  });

  it('relaxes script-src only for the dev server', () => {
    const policy = buildContentSecurityPolicy({ nonce: 'abc123', development: true });
    expect(policy).toContain("'unsafe-eval'");
    expect(policy).not.toContain('nonce-abc123');
    expect(policy).not.toContain('upgrade-insecure-requests');
  });
});
