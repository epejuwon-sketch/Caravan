import { lookup as dnsLookup } from 'node:dns/promises';

/**
 * URL and address safety for source retrieval.
 *
 * The ingestion service fetches pages on behalf of staff, so a malicious or
 * compromised source URL must never reach the loopback interface, a private
 * network, a cloud metadata endpoint or an internal service. Everything here is
 * pure except `assertPublicResolution`, which takes an injectable resolver so
 * the policy can be tested without touching real DNS.
 */

export type AddressClass =
  | 'public'
  | 'loopback'
  | 'private'
  | 'link_local'
  | 'unspecified'
  | 'multicast'
  | 'reserved'
  | 'invalid';

/** Parses a dotted-quad IPv4 address. Rejects shorthand and out-of-range octets. */
export function parseIpv4(value: string): number[] | null {
  const parts = value.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    // Decimal only: a leading zero is an octal alias in some resolvers.
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    octets.push(octet);
  }
  return octets;
}

export function classifyIpv4(octets: readonly number[]): AddressClass {
  const [a = 0, b = 0] = octets;
  if (a === 0) return 'unspecified';
  if (a === 10) return 'private';
  if (a === 127) return 'loopback';
  if (a === 169 && b === 254) return 'link_local'; // includes 169.254.169.254
  if (a === 172 && b >= 16 && b <= 31) return 'private';
  if (a === 192 && b === 168) return 'private';
  if (a === 100 && b >= 64 && b <= 127) return 'private'; // carrier-grade NAT
  if (a === 198 && (b === 18 || b === 19)) return 'private'; // benchmarking
  if (a === 192 && b === 0) return 'reserved';
  if (a === 198 && b === 51) return 'reserved'; // documentation
  if (a === 203 && b === 0) return 'reserved';
  if (a >= 224 && a <= 239) return 'multicast';
  if (a >= 240) return 'reserved';
  return 'public';
}

/** Expands an IPv6 address into eight 16-bit groups, or null when malformed. */
export function parseIpv6(value: string): number[] | null {
  let address = (value.split('%')[0] ?? '').trim();
  if (!address.includes(':')) return null;

  // A trailing dotted quad (::ffff:127.0.0.1) is the IPv4-mapped form.
  const embedded = /^(.*:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(address);
  if (embedded) {
    const octets = parseIpv4(embedded[2] ?? '');
    if (!octets) return null;
    const [a = 0, b = 0, c = 0, d = 0] = octets;
    address = `${embedded[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }

  const separator = address.indexOf('::');
  const hasCompression = separator !== -1;
  const head = hasCompression ? address.slice(0, separator) : address;
  const tail = hasCompression ? address.slice(separator + 2) : '';

  const headGroups = head === '' ? [] : head.split(':');
  const tailGroups = tail === '' ? [] : tail.split(':');
  const missing = 8 - headGroups.length - tailGroups.length;

  if (!hasCompression && missing !== 0) return null;
  if (hasCompression && (missing < 0 || address.split('::').length > 2)) return null;

  const groups = [
    ...headGroups,
    ...Array<string>(hasCompression ? missing : 0).fill('0'),
    ...tailGroups,
  ];
  if (groups.length !== 8) return null;

  const parsed: number[] = [];
  for (const group of groups) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null;
    parsed.push(parseInt(group, 16));
  }
  return parsed;
}

export function classifyIpv6(groups: readonly number[]): AddressClass {
  if (groups.every((group) => group === 0)) return 'unspecified';

  if (groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1) return 'loopback';

  const firstFiveZero = groups.slice(0, 5).every((group) => group === 0);
  // ::ffff:a.b.c.d (IPv4-mapped) and the deprecated ::a.b.c.d (IPv4-compatible)
  // both carry a full IPv4 address in the last two groups.
  if (firstFiveZero && (groups[5] === 0xffff || groups[5] === 0)) {
    const g6 = groups[6] ?? 0;
    const g7 = groups[7] ?? 0;
    return classifyIpv4([(g6 >> 8) & 0xff, g6 & 0xff, (g7 >> 8) & 0xff, g7 & 0xff]);
  }

  const first = groups[0] ?? 0;
  if ((first & 0xfe00) === 0xfc00) return 'private'; // unique local fc00::/7
  if ((first & 0xffc0) === 0xfe80) return 'link_local'; // fe80::/10
  if ((first & 0xff00) === 0xff00) return 'multicast';
  if (first === 0x2001 && groups[1] === 0x0db8) return 'reserved'; // documentation
  return 'public';
}

/** Classifies any IP literal, returning `invalid` when it cannot be parsed. */
export function classifyAddress(address: string): AddressClass {
  const trimmed = address.trim();
  if (trimmed.includes(':')) {
    const groups = parseIpv6(trimmed);
    return groups ? classifyIpv6(groups) : 'invalid';
  }
  const octets = parseIpv4(trimmed);
  return octets ? classifyIpv4(octets) : 'invalid';
}

const BLOCKED_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.home.arpa',
  '.lan',
  '.intranet',
  '.corp',
];

/** Hostnames that resolve inside the operator's own network by convention. */
export function isBlockedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');

  if (host === '' || host === 'localhost' || host.endsWith('.localhost')) return true;
  if (!host.includes('.')) return true; // single-label names are internal DNS
  if (BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
  // A numeric-only host such as 2130706433 is an IPv4 alias, never a public name.
  if (/^\d+$/.test(host.replace(/\./g, ''))) return true;

  return false;
}

export type UrlValidation = { ok: true; url: URL } | { ok: false; reason: string };

const ALLOWED_PORTS = new Set(['', '80', '443']);

/**
 * String-level validation of a source URL. Network-level checks happen in
 * `assertPublicResolution`, because only DNS knows what a hostname points at.
 */
export function validateSourceUrl(raw: string): UrlValidation {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, reason: 'The URL could not be parsed.' };
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { ok: false, reason: 'Only http and https sources can be retrieved.' };
  }

  if (url.username || url.password) {
    return { ok: false, reason: 'Credentials in a source URL are not allowed.' };
  }

  if (!ALLOWED_PORTS.has(url.port)) {
    return { ok: false, reason: 'Only ports 80 and 443 are allowed for retrieval.' };
  }

  if (url.hostname.startsWith('[')) {
    return { ok: false, reason: 'IP-literal hosts are not accepted; use the provider hostname.' };
  }

  const octets = parseIpv4(url.hostname);
  if (octets) {
    return classifyIpv4(octets) === 'public'
      ? { ok: true, url }
      : { ok: false, reason: 'The address is not a public internet address.' };
  }

  if (isBlockedHostname(url.hostname)) {
    return { ok: false, reason: 'The hostname points at a private or local network.' };
  }

  return { ok: true, url };
}

export type ResolvedAddress = { address: string; family: number };

export type LookupFn = (hostname: string) => Promise<readonly ResolvedAddress[]>;

export const defaultLookup: LookupFn = async (hostname) => {
  const records = await dnsLookup(hostname, { all: true, verbatim: true });
  return records.map((record) => ({ address: record.address, family: record.family }));
};

export type ResolutionResult =
  { ok: true; address: ResolvedAddress } | { ok: false; reason: string };

/**
 * Resolves the hostname and refuses the request unless every answer is public.
 * Checking all answers defends against split-horizon DNS; the transport then
 * connects to the exact address that was checked, so a second lookup cannot
 * swap in a private one.
 */
export async function assertPublicResolution(
  url: URL,
  lookup: LookupFn = defaultLookup,
): Promise<ResolutionResult> {
  const literal = parseIpv4(url.hostname);
  if (literal) {
    return classifyIpv4(literal) === 'public'
      ? { ok: true, address: { address: url.hostname, family: 4 } }
      : { ok: false, reason: 'The address is not a public internet address.' };
  }

  let records: readonly ResolvedAddress[];
  try {
    records = await lookup(url.hostname);
  } catch {
    return { ok: false, reason: 'The hostname could not be resolved.' };
  }

  if (records.length === 0) {
    return { ok: false, reason: 'The hostname did not resolve to any address.' };
  }

  for (const record of records) {
    if (classifyAddress(record.address) !== 'public') {
      return { ok: false, reason: 'The hostname resolves to a private or local address.' };
    }
  }

  const first = records[0];
  return first ? { ok: true, address: first } : { ok: false, reason: 'No usable address.' };
}

const TRACKING_PARAMS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'gclid',
  'fbclid',
  'mc_cid',
  'mc_eid',
  'ref',
];

/**
 * Canonical form used for duplicate detection. Two URLs that differ only by
 * tracking parameters or a fragment are the same document.
 */
export function canonicaliseUrl(raw: string): string {
  try {
    const url = new URL(raw);
    url.hash = '';
    url.hostname = url.hostname.toLowerCase();
    if (
      (url.protocol === 'https:' && url.port === '443') ||
      (url.protocol === 'http:' && url.port === '80')
    ) {
      url.port = '';
    }
    for (const param of TRACKING_PARAMS) url.searchParams.delete(param);
    url.searchParams.sort();
    const search = url.searchParams.toString();
    const path = url.pathname.replace(/\/+$/, '');
    return `${url.protocol}//${url.host}${path}${search ? `?${search}` : ''}`;
  } catch {
    return raw.trim();
  }
}

/** True when two URLs point at the same canonical document. */
export function sameCanonicalUrl(a: string, b: string): boolean {
  return canonicaliseUrl(a) === canonicaliseUrl(b);
}
