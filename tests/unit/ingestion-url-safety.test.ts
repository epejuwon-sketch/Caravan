import { describe, expect, it } from 'vitest';
import {
  assertPublicResolution,
  canonicaliseUrl,
  classifyAddress,
  isBlockedHostname,
  parseIpv4,
  sameCanonicalUrl,
  validateSourceUrl,
  type LookupFn,
} from '@/modules/ingestion/url-safety';

const publicLookup: LookupFn = async () => [{ address: '93.184.216.34', family: 4 }];

describe('IPv4 classification', () => {
  it.each([
    ['10.0.0.1', 'private'],
    ['172.16.0.1', 'private'],
    ['172.31.255.255', 'private'],
    ['192.168.1.1', 'private'],
    ['127.0.0.1', 'loopback'],
    ['169.254.169.254', 'link_local'],
    ['100.64.0.1', 'private'],
    ['0.0.0.0', 'unspecified'],
    ['224.0.0.1', 'multicast'],
    ['255.255.255.255', 'reserved'],
    ['198.51.100.10', 'reserved'],
    ['8.8.8.8', 'public'],
    ['93.184.216.34', 'public'],
  ])('%s is %s', (address, expected) => {
    expect(classifyAddress(address)).toBe(expected);
  });

  it('rejects shorthand and octal-style IPv4 forms', () => {
    expect(parseIpv4('127.1')).toBeNull();
    expect(parseIpv4('0177.0.0.1')).toBeNull();
    expect(parseIpv4('256.0.0.1')).toBeNull();
    expect(parseIpv4('1.2.3.4.5')).toBeNull();
  });
});

describe('IPv6 classification', () => {
  it.each([
    ['::1', 'loopback'],
    ['::', 'unspecified'],
    ['::ffff:127.0.0.1', 'loopback'],
    ['::ffff:8.8.8.8', 'public'],
    ['fd00::1', 'private'],
    ['fc00::1', 'private'],
    ['fe80::1', 'link_local'],
    ['ff02::1', 'multicast'],
    ['2001:db8::1', 'reserved'],
    ['2606:4700:4700::1111', 'public'],
  ])('%s is %s', (address, expected) => {
    expect(classifyAddress(address)).toBe(expected);
  });
});

describe('validateSourceUrl', () => {
  it('accepts a public https URL', () => {
    const result = validateSourceUrl('https://grants.gov.ng/opportunities');
    expect(result.ok).toBe(true);
  });

  it.each([
    ['http://localhost/grants'],
    ['http://localhost:8080/grants'],
    ['https://intranet/grants'],
    ['https://portal.internal/grants'],
    ['https://printer.local/grants'],
    ['https://127.0.0.1/grants'],
    ['https://10.1.2.3/grants'],
    ['https://169.254.169.254/latest/meta-data'],
    ['https://user:pass@grants.gov.ng/apply'],
    ['ftp://grants.gov.ng/apply'],
    ['file:///etc/passwd'],
    ['https://grants.gov.ng:8443/apply'],
    ['https://[::1]/grants'],
    ['https://2130706433/grants'],
  ])('refuses %s', (url) => {
    expect(validateSourceUrl(url).ok).toBe(false);
  });

  it('explains why a hostname is refused', () => {
    const result = validateSourceUrl('http://localhost/grants');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/private or local/i);
  });

  it('flags reserved internal suffixes', () => {
    expect(isBlockedHostname('service.home.arpa')).toBe(true);
    expect(isBlockedHostname('grants.gov.ng')).toBe(false);
  });
});

describe('assertPublicResolution', () => {
  it('accepts a hostname whose every answer is public', async () => {
    const url = new URL('https://grants.gov.ng/apply');
    const result = await assertPublicResolution(url, publicLookup);
    expect(result).toEqual({ ok: true, address: { address: '93.184.216.34', family: 4 } });
  });

  it('refuses when any answer points inside a private network', async () => {
    const url = new URL('https://grants.example.org/apply');
    const mixed: LookupFn = async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.7', family: 4 },
    ];
    const result = await assertPublicResolution(url, mixed);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/private or local/i);
  });

  it('refuses an unresolvable hostname', async () => {
    const failing: LookupFn = async () => {
      throw new Error('ENOTFOUND');
    };
    const result = await assertPublicResolution(new URL('https://missing.example/'), failing);
    expect(result.ok).toBe(false);
  });

  it('refuses a hostname that resolves to nothing', async () => {
    const empty: LookupFn = async () => [];
    const result = await assertPublicResolution(new URL('https://empty.example/'), empty);
    expect(result.ok).toBe(false);
  });
});

describe('canonicaliseUrl', () => {
  it('removes tracking parameters, fragments, default ports and trailing slashes', () => {
    expect(
      canonicaliseUrl('https://Grants.gov.ng:443/apply/?utm_source=newsletter&b=2&a=1#deadline'),
    ).toBe('https://grants.gov.ng/apply?a=1&b=2');
  });

  it('treats two variants of the same document as equal', () => {
    expect(
      sameCanonicalUrl(
        'https://grants.gov.ng/apply?utm_campaign=spring',
        'https://grants.gov.ng/apply/',
      ),
    ).toBe(true);
  });

  it('keeps different paths apart', () => {
    expect(sameCanonicalUrl('https://grants.gov.ng/a', 'https://grants.gov.ng/b')).toBe(false);
  });
});
