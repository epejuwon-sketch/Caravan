import "server-only";

import { isIP } from "node:net";

/**
 * URL and address policy for outbound retrieval.
 *
 * The threat is server-side request forgery: a registered source, a redirect or
 * a DNS answer that points CARAVAN at loopback, a private network, a cloud
 * metadata endpoint or a link-local device. Every hop is checked here before a
 * socket is opened, and the resolved addresses are checked again because a
 * hostname is not an address.
 */

export type BlockedReason =
  | "invalid_url"
  | "unsupported_scheme"
  | "credentials_in_url"
  | "unsupported_port"
  | "blocked_hostname"
  | "blocked_address"
  | "unresolvable_host"
  | "domain_not_allowed";

export class UnsafeUrlError extends Error {
  readonly reason: BlockedReason;

  constructor(reason: BlockedReason, message: string) {
    super(message);
    this.name = "UnsafeUrlError";
    this.reason = reason;
  }
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata",
  "metadata.google.internal",
  "instance-data",
]);

/** Reserved suffixes that never resolve to a public service. */
const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa"];

interface V4Range {
  readonly network: number;
  readonly bits: number;
  readonly label: string;
}

function v4ToInt(address: string): number {
  const parts = address.split(".").map((part) => Number.parseInt(part, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return Number.NaN;
  }
  return ((parts[0]! << 24) >>> 0) + (parts[1]! << 16) + (parts[2]! << 8) + parts[3]!;
}

const V4_BLOCKED: readonly V4Range[] = [
  { network: v4ToInt("0.0.0.0"), bits: 8, label: "this-network" },
  { network: v4ToInt("10.0.0.0"), bits: 8, label: "private" },
  { network: v4ToInt("100.64.0.0"), bits: 10, label: "cgnat" },
  { network: v4ToInt("127.0.0.0"), bits: 8, label: "loopback" },
  { network: v4ToInt("169.254.0.0"), bits: 16, label: "link-local" },
  { network: v4ToInt("172.16.0.0"), bits: 12, label: "private" },
  { network: v4ToInt("192.0.0.0"), bits: 24, label: "reserved" },
  { network: v4ToInt("192.0.2.0"), bits: 24, label: "documentation" },
  { network: v4ToInt("192.168.0.0"), bits: 16, label: "private" },
  { network: v4ToInt("198.18.0.0"), bits: 15, label: "benchmark" },
  { network: v4ToInt("198.51.100.0"), bits: 24, label: "documentation" },
  { network: v4ToInt("203.0.113.0"), bits: 24, label: "documentation" },
  { network: v4ToInt("224.0.0.0"), bits: 4, label: "multicast" },
  { network: v4ToInt("240.0.0.0"), bits: 4, label: "reserved" },
];

function inV4Range(address: number, range: V4Range): boolean {
  const mask = range.bits === 0 ? 0 : (0xffffffff << (32 - range.bits)) >>> 0;
  return (address & mask) >>> 0 === (range.network & mask) >>> 0;
}

function classifyV4(address: string): string | null {
  const value = v4ToInt(address);
  if (Number.isNaN(value)) return "invalid";
  for (const range of V4_BLOCKED) {
    if (inV4Range(value, range)) return range.label;
  }
  return null;
}

/** Expands an IPv6 literal into its eight 16-bit groups. */
function ipv6Groups(address: string): number[] | null {
  let input = address.split("%")[0]!;
  if (input.startsWith("[") && input.endsWith("]")) input = input.slice(1, -1);

  // Embedded dotted IPv4 at the end (::ffff:127.0.0.1, 64:ff9b::10.0.0.1).
  const lastColon = input.lastIndexOf(":");
  const tail = input.slice(lastColon + 1);
  if (tail.includes(".")) {
    const v4 = v4ToInt(tail);
    if (Number.isNaN(v4)) return null;
    input =
      input.slice(0, lastColon + 1) +
      `${((v4 >>> 16) & 0xffff).toString(16)}:${(v4 & 0xffff).toString(16)}`;
  }

  const halves = input.split("::");
  if (halves.length > 2) return null;

  const parse = (part: string): number[] =>
    part.length === 0 ? [] : part.split(":").map((group) => Number.parseInt(group, 16));

  const head = parse(halves[0] ?? "");
  const tailGroups = halves.length === 2 ? parse(halves[1] ?? "") : [];
  if (
    [...head, ...tailGroups].some(
      (group) => !Number.isInteger(group) || group < 0 || group > 0xffff,
    )
  ) {
    return null;
  }

  const missing = 8 - head.length - tailGroups.length;
  if (halves.length === 1 ? missing !== 0 : missing < 0) return null;
  return [
    ...head,
    ...Array.from({ length: Math.max(missing, 0) }, () => 0),
    ...tailGroups,
  ];
}

function classifyV6(address: string): string | null {
  const groups = ipv6Groups(address);
  if (!groups) return "invalid";

  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];

  const isZeroPrefix = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0;
  if (isZeroPrefix && g5 === 0 && g6 === 0 && g7 === 0) return "unspecified";
  if (isZeroPrefix && g5 === 0 && g6 === 0 && g7 === 1) return "loopback";

  // IPv4-mapped (::ffff:0:0/96) and NAT64 (64:ff9b::/96) embed an IPv4 address.
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    const v4 = `${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`;
    return classifyV4(v4) ?? null;
  }
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    const v4 = `${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`;
    return classifyV4(v4) ?? null;
  }

  if ((g0 & 0xfe00) === 0xfc00) return "unique-local";
  if ((g0 & 0xffc0) === 0xfe80) return "link-local";
  if ((g0 & 0xff00) === 0xff00) return "multicast";
  if (g0 === 0x2001 && g1 === 0x0db8) return "documentation";
  if (g0 === 0x2002) return "6to4";
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return "discard";
  return null;
}

/**
 * Returns a block reason for a literal address, or null when it is public.
 * Used both for URL hostnames and for DNS answers, so the same rules apply.
 */
export function classifyAddress(address: string): string | null {
  const family = isIP(address);
  if (family === 4) return classifyV4(address);
  if (family === 6) return classifyV6(address);
  return "invalid";
}

export interface UrlPolicyOptions {
  /** Only these registrable domains (and their subdomains) may be fetched. */
  readonly allowedDomains?: readonly string[];
  /** HTTP is refused unless a source explicitly opts in. */
  readonly allowHttp?: boolean;
}

export function hostMatchesDomain(hostname: string, domain: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  const suffix = domain.toLowerCase().replace(/\.$/, "");
  return host === suffix || host.endsWith(`.${suffix}`);
}

export function isHostAllowed(
  hostname: string,
  allowedDomains: readonly string[],
): boolean {
  return allowedDomains.some((domain) => hostMatchesDomain(hostname, domain));
}

/**
 * Validates a URL's syntax, scheme, credentials, port and hostname. It does
 * not resolve DNS: `assertResolvedAddressesArePublic` does that separately.
 */
export function assertSafeUrl(raw: string, options: UrlPolicyOptions = {}): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeUrlError("invalid_url", "The URL could not be parsed.");
  }

  if (url.protocol !== "https:" && !(options.allowHttp && url.protocol === "http:")) {
    throw new UnsafeUrlError("unsupported_scheme", "Only https URLs may be retrieved.");
  }
  if (url.username !== "" || url.password !== "") {
    throw new UnsafeUrlError(
      "credentials_in_url",
      "Credentials are not allowed in a URL.",
    );
  }

  const port =
    url.port === "" ? (url.protocol === "https:" ? 443 : 80) : Number(url.port);
  if (port !== 443 && !(options.allowHttp && port === 80)) {
    throw new UnsafeUrlError(
      "unsupported_port",
      "Only the default HTTPS port is allowed.",
    );
  }

  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (hostname === "") {
    throw new UnsafeUrlError("invalid_url", "The URL has no hostname.");
  }
  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    BLOCKED_SUFFIXES.some((s) => hostname.endsWith(s))
  ) {
    throw new UnsafeUrlError("blocked_hostname", "The hostname is not routable.");
  }

  const literal = isIP(hostname.replace(/^\[|\]$/g, ""));
  if (literal !== 0) {
    const reason = classifyAddress(hostname.replace(/^\[|\]$/g, ""));
    if (reason) {
      throw new UnsafeUrlError(
        "blocked_address",
        `The address is not public (${reason}).`,
      );
    }
  }

  if (options.allowedDomains && options.allowedDomains.length > 0) {
    if (!isHostAllowed(hostname, options.allowedDomains)) {
      throw new UnsafeUrlError("domain_not_allowed", "The domain is not registered.");
    }
  }

  return url;
}

export interface ResolvedAddress {
  readonly address: string;
  readonly family: number;
}

/**
 * Every resolved address must be public. A host that resolves to one public and
 * one private address is refused outright: choosing the public one would still
 * leave the private answer usable by a later connection.
 */
export function assertResolvedAddressesArePublic(
  addresses: readonly ResolvedAddress[],
): void {
  if (addresses.length === 0) {
    throw new UnsafeUrlError("unresolvable_host", "The hostname did not resolve.");
  }
  for (const entry of addresses) {
    const reason = classifyAddress(entry.address);
    if (reason) {
      throw new UnsafeUrlError(
        "blocked_address",
        `The host resolves to a non-public address (${reason}).`,
      );
    }
  }
}
