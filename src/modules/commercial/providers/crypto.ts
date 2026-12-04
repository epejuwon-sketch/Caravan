import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/** Constant-time comparison of two strings, used for webhook signatures. */
export function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function hmacHex(
  algorithm: "sha256" | "sha512",
  secret: string,
  body: string,
): string {
  return createHmac(algorithm, secret).update(body, "utf8").digest("hex");
}

export function sha256Hex(body: string): string {
  return createHash("sha256").update(body, "utf8").digest("hex");
}

/**
 * Converts a provider's major-unit amount (e.g. 15000.5) to integer minor units.
 * Returns null rather than rounding when the provider sends more precision than
 * the currency allows, because a guessed amount is worse than a rejected one.
 */
export function majorToMinor(value: unknown, minorUnit = 2): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const text = String(value).trim();
  const match = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(text);
  if (!match) return null;
  const fraction = match[2] ?? "";
  if (fraction.length > minorUnit) return null;
  const minor =
    BigInt(match[1] ?? "0") * 10n ** BigInt(minorUnit) +
    BigInt(fraction.padEnd(minorUnit, "0"));
  if (minor > 10_000_000_000_000n) return null;
  return Number(minor);
}

/**
 * Reads an amount that the provider already expresses in minor units (Paystack
 * sends kobo). Non-integers are refused rather than rounded.
 */
export function toMinorInteger(value: unknown): number | null {
  if (typeof value === "number") {
    if (!Number.isInteger(value) || value < 0 || value > 10_000_000_000_000) return null;
    return value;
  }
  if (typeof value === "string") {
    const text = value.trim();
    if (!/^\d{1,14}$/.test(text)) return null;
    const parsed = Number(text);
    return parsed <= 10_000_000_000_000 ? parsed : null;
  }
  return null;
}

/** Converts integer minor units to a major-unit decimal string, exactly. */
export function minorToMajorString(amountMinor: number, minorUnit = 2): string {
  const absolute = BigInt(Math.abs(amountMinor));
  const divisor = 10n ** BigInt(minorUnit);
  const whole = absolute / divisor;
  const fraction = absolute % divisor;
  if (minorUnit === 0) return whole.toString();
  return `${whole}.${fraction.toString().padStart(minorUnit, "0")}`;
}
