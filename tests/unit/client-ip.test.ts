import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TRUSTED_PROXY_HOPS,
  getClientIp,
  hashIp,
  trustedProxyHops,
} from '@/modules/identity/ip';

function headers(values: Record<string, string>): Headers {
  return new Headers(values);
}

describe('client ip extraction', () => {
  it('defaults to one trusted proxy hop', () => {
    expect(trustedProxyHops({})).toBe(DEFAULT_TRUSTED_PROXY_HOPS);
    expect(DEFAULT_TRUSTED_PROXY_HOPS).toBe(1);
  });

  it('ignores a client-supplied prefix on the forwarded chain', () => {
    // The client sent "1.2.3.4"; our proxy appended the real peer.
    const value = headers({ 'x-forwarded-for': '1.2.3.4, 203.0.113.9' });
    expect(getClientIp(value, { trustedHops: 1 })).toBe('203.0.113.9');
  });

  it('walks back from the right for several trusted proxies', () => {
    // Two proxies: the last two entries are ours, so the client is the
    // leftmost of them. Everything before it is attacker-controlled.
    const value = headers({ 'x-forwarded-for': 'spoofed, 198.51.100.7, 10.0.0.2' });
    expect(getClientIp(value, { trustedHops: 2 })).toBe('198.51.100.7');
  });

  it('returns null rather than trusting a chain shorter than the hop count', () => {
    const value = headers({ 'x-forwarded-for': '203.0.113.9' });
    expect(getClientIp(value, { trustedHops: 2 })).toBeNull();
  });

  it('falls back to x-real-ip, then to null', () => {
    expect(getClientIp(headers({ 'x-real-ip': '203.0.113.5' }), { trustedHops: 1 })).toBe(
      '203.0.113.5',
    );
    expect(getClientIp(headers({}), { trustedHops: 1 })).toBeNull();
  });

  it('ignores forwarded headers entirely when no proxy is trusted', () => {
    const value = headers({ 'x-forwarded-for': '1.2.3.4, 203.0.113.9', 'x-real-ip': '1.2.3.4' });
    expect(getClientIp(value, { trustedHops: 0 })).toBeNull();
  });

  it('rejects a malformed hop setting instead of trusting it', () => {
    expect(trustedProxyHops({ TRUSTED_PROXY_HOPS: 'two' })).toBe(DEFAULT_TRUSTED_PROXY_HOPS);
    expect(trustedProxyHops({ TRUSTED_PROXY_HOPS: '-1' })).toBe(DEFAULT_TRUSTED_PROXY_HOPS);
    expect(trustedProxyHops({ TRUSTED_PROXY_HOPS: '99' })).toBe(DEFAULT_TRUSTED_PROXY_HOPS);
    expect(trustedProxyHops({ TRUSTED_PROXY_HOPS: '0' })).toBe(0);
    expect(trustedProxyHops({ TRUSTED_PROXY_HOPS: '2' })).toBe(2);
  });

  it('hashes with the configured salt and never returns the raw address', () => {
    const hash = hashIp('203.0.113.9', { IP_HASH_SALT: 'salt' });
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain('203.0.113.9');
    expect(hash).toBe(hashIp('203.0.113.9', { IP_HASH_SALT: 'salt' }));
    expect(hash).not.toBe(hashIp('203.0.113.9', { IP_HASH_SALT: 'other' }));
    expect(hashIp(null, {})).toBeNull();
  });
});
