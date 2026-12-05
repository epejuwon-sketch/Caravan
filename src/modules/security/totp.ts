import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * RFC 4648 base32 and RFC 6238 TOTP, implemented locally so the dependency
 * surface stays small. Verified against the RFC 6238 SHA-1 test vectors.
 */

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

export function base32Decode(input: string): Buffer {
  const normalised = input.toUpperCase().replace(/[\s=]/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of normalised) {
    const index = ALPHABET.indexOf(char);
    if (index === -1) throw new Error("Invalid base32 character.");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** 160-bit secret, the size RFC 4226 recommends for HMAC-SHA-1. */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

export interface TotpOptions {
  readonly digits?: number;
  readonly periodSeconds?: number;
}

export function generateTotp(
  secret: string,
  timestampMs: number = Date.now(),
  options: TotpOptions = {},
): string {
  const digits = options.digits ?? 6;
  const period = options.periodSeconds ?? 30;
  const counter = Math.floor(timestampMs / 1000 / period);
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac("sha1", base32Decode(secret)).update(buffer).digest();
  const offset = (hmac.at(hmac.length - 1) ?? 0) & 0x0f;
  const binary = hmac.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 10 ** digits).padStart(digits, "0");
}

/**
 * Returns the absolute TOTP step the code matched, or null.
 *
 * The step is returned so the caller can refuse a replay: a code stays valid
 * for its whole window, and without this the same six digits can be used again
 * until the window closes.
 */
export function verifyTotpStep(
  secret: string,
  code: string,
  options: TotpOptions & {
    readonly timestampMs?: number;
    readonly window?: number;
  } = {},
): number | null {
  const candidate = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(candidate)) return null;
  const window = options.window ?? 1;
  const periodMs = (options.periodSeconds ?? 30) * 1000;
  const now = options.timestampMs ?? Date.now();
  const currentStep = Math.floor(now / periodMs);
  for (let offset = -window; offset <= window; offset += 1) {
    const step = currentStep + offset;
    const expected = generateTotp(secret, step * periodMs, options);
    const a = Buffer.from(candidate);
    const b = Buffer.from(expected);
    if (a.length === b.length && timingSafeEqual(a, b)) return step;
  }
  return null;
}

/** Accepts the current step and one step either side, tolerating clock drift. */
export function verifyTotp(
  secret: string,
  code: string,
  options: TotpOptions & {
    readonly timestampMs?: number;
    readonly window?: number;
  } = {},
): boolean {
  return verifyTotpStep(secret, code, options) !== null;
}

export function totpUri(options: {
  readonly secret: string;
  readonly accountName: string;
  readonly issuer?: string;
}): string {
  const issuer = options.issuer ?? "CARAVAN";
  const label = encodeURIComponent(`${issuer}:${options.accountName}`);
  const params = new URLSearchParams({
    secret: options.secret,
    issuer,
    algorithm: "SHA1",
    digits: "6",
    period: "30",
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}
