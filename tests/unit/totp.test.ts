import { describe, expect, it } from "vitest";

import {
  base32Decode,
  base32Encode,
  generateTotp,
  generateTotpSecret,
  totpUri,
  verifyTotp,
} from "@/modules/security/totp";

// RFC 6238 Appendix B, SHA-1 rows. The RFC prints 8 digits; the first six are
// what a 6-digit authenticator shows.
const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const RFC_VECTORS: readonly [number, string][] = [
  [59, "94287082"],
  [1111111109, "07081804"],
  [1111111111, "14050471"],
  [1234567890, "89005924"],
  [2000000000, "69279037"],
  [20000000000, "65353130"],
];

describe("TOTP", () => {
  it("matches the RFC 6238 SHA-1 vectors", () => {
    for (const [seconds, expected] of RFC_VECTORS) {
      expect(generateTotp(RFC_SECRET, seconds * 1000, { digits: 8 })).toBe(expected);
    }
  });

  it("produces six digits by default", () => {
    expect(generateTotp(RFC_SECRET, 59_000)).toMatch(/^\d{6}$/);
    expect(generateTotp(RFC_SECRET, 59_000)).toBe("287082");
  });

  it("accepts one step of drift and rejects a stale code", () => {
    const now = 1_700_000_000_000;
    const code = generateTotp(RFC_SECRET, now);
    expect(verifyTotp(RFC_SECRET, code, { timestampMs: now })).toBe(true);
    expect(verifyTotp(RFC_SECRET, code, { timestampMs: now + 30_000 })).toBe(true);
    expect(verifyTotp(RFC_SECRET, code, { timestampMs: now + 120_000 })).toBe(false);
  });

  it("rejects malformed codes without throwing", () => {
    expect(verifyTotp(RFC_SECRET, "12345")).toBe(false);
    expect(verifyTotp(RFC_SECRET, "abcdef")).toBe(false);
    expect(verifyTotp(RFC_SECRET, "")).toBe(false);
  });

  it("round-trips base32 and generates a 160-bit secret", () => {
    const bytes = Buffer.from("caravan-totp-test");
    expect(base32Decode(base32Encode(bytes)).equals(bytes)).toBe(true);
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]+$/);
    expect(base32Decode(secret)).toHaveLength(20);
  });

  it("builds an otpauth URI without leaking anything else", () => {
    const uri = totpUri({ secret: "ABC234", accountName: "ops@example.com" });
    expect(uri.startsWith("otpauth://totp/")).toBe(true);
    expect(uri).toContain("secret=ABC234");
    expect(uri).toContain("issuer=CARAVAN");
    expect(uri).toContain("digits=6");
  });
});
