import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPaystackProvider, isSafeCheckoutUrl } from '@/modules/billing/payments/paystack';

const config = {
  secretKey: 'sk_test_example',
  webhookSecret: null,
  baseUrl: 'https://api.paystack.co',
  timeoutMs: 5_000,
  mode: 'sandbox' as const,
};

describe('checkout url allowlist', () => {
  it('accepts an https Paystack checkout address', () => {
    expect(
      isSafeCheckoutUrl('https://checkout.paystack.com/abc123?trk=1', 'https://api.paystack.co'),
    ).toBe(true);
    expect(
      isSafeCheckoutUrl('https://api.paystack.co/checkout/abc', 'https://api.paystack.co'),
    ).toBe(true);
  });

  it('refuses another host, a downgrade, credentials and malformed input', () => {
    expect(isSafeCheckoutUrl('https://evil.example/pay', 'https://api.paystack.co')).toBe(false);
    expect(isSafeCheckoutUrl('http://checkout.paystack.com/abc', 'https://api.paystack.co')).toBe(
      false,
    );
    expect(
      isSafeCheckoutUrl('https://user:pass@checkout.paystack.com/abc', 'https://api.paystack.co'),
    ).toBe(false);
    expect(isSafeCheckoutUrl('javascript:alert(1)', 'https://api.paystack.co')).toBe(false);
    expect(isSafeCheckoutUrl('not a url', 'https://api.paystack.co')).toBe(false);
    expect(isSafeCheckoutUrl('//checkout.paystack.com/abc', 'https://api.paystack.co')).toBe(false);
  });

  it('does not treat a look-alike host as the provider', () => {
    expect(isSafeCheckoutUrl('https://checkout.paystack.com.evil.example/x', config.baseUrl)).toBe(
      false,
    );
  });
});

describe('initializePayment with a hostile checkout address', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fails instead of returning a redirect to another origin', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              status: true,
              data: { authorization_url: 'https://evil.example/steal' },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
      ),
    );

    const provider = createPaystackProvider(config);
    const result = await provider.initializePayment({
      email: 'applicant@example.com',
      amountMinor: 100_000,
      currencyCode: 'NGN',
      reference: 'CVN-TEST-1',
      callbackUrl: 'https://caravan.example/billing',
      metadata: {},
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('provider_error');
    expect(JSON.stringify(result)).not.toContain('evil.example');
  });

  it('returns a recognised checkout address', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              status: true,
              data: { authorization_url: 'https://checkout.paystack.com/xyz' },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
      ),
    );

    const provider = createPaystackProvider(config);
    const result = await provider.initializePayment({
      email: 'applicant@example.com',
      amountMinor: 100_000,
      currencyCode: 'NGN',
      reference: 'CVN-TEST-2',
      callbackUrl: 'https://caravan.example/billing',
      metadata: {},
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.authorizationUrl).toBe('https://checkout.paystack.com/xyz');
  });
});
