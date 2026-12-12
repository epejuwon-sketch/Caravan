import { describe, expect, it } from 'vitest';
import {
  CsrfError,
  assertCsrfToken,
  generateCsrfToken,
  isSameOrigin,
} from '@/modules/identity/csrf';
import { safeRedirectPath } from '@/modules/identity/constants';

describe('csrf double submit', () => {
  it('accepts a matching token', () => {
    const token = generateCsrfToken();
    expect(() => assertCsrfToken(token, token)).not.toThrow();
  });

  it('rejects a mismatched, missing or non-string token', () => {
    const token = generateCsrfToken();
    expect(() => assertCsrfToken(generateCsrfToken(), token)).toThrow(CsrfError);
    expect(() => assertCsrfToken(undefined, token)).toThrow(CsrfError);
    expect(() => assertCsrfToken(token, null)).toThrow(CsrfError);
    expect(() => assertCsrfToken(['array'], token)).toThrow(CsrfError);
  });

  it('checks same-origin requests', () => {
    expect(isSameOrigin('https://caravan.example', 'caravan.example')).toBe(true);
    expect(isSameOrigin('https://evil.example', 'caravan.example')).toBe(false);
    expect(isSameOrigin(null, 'caravan.example')).toBe(false);
    expect(isSameOrigin('not-a-url', 'caravan.example')).toBe(false);
  });
});

describe('post-sign-in redirects', () => {
  it('only allows internal paths', () => {
    expect(safeRedirectPath('/organisations/acme')).toBe('/organisations/acme');
    expect(safeRedirectPath('https://evil.example')).toBe('/account');
    expect(safeRedirectPath('//evil.example')).toBe('/account');
    expect(safeRedirectPath('/\\evil.example')).toBe('/account');
    expect(safeRedirectPath(undefined)).toBe('/account');
    expect(safeRedirectPath(['/a'])).toBe('/account');
  });
});
