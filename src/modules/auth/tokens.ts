import "server-only";

import { createHash, randomBytes } from "node:crypto";

/**
 * Single-use token generation. Only the SHA-256 hash is stored, so a database
 * read does not yield a usable verification or recovery link. SHA-256 without
 * a salt is appropriate here because the token is 256 bits of randomness, not
 * a low-entropy secret.
 */

const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function generateToken(): { token: string; hash: string } {
  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  return { token, hash: hashToken(token) };
}

export function isWellFormedToken(token: string): boolean {
  return TOKEN_PATTERN.test(token);
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Hashes a client IP for storage without keeping the address itself. */
export function hashIdentifier(value: string | undefined): string | null {
  if (!value) return null;
  return createHash("sha256").update(value, "utf8").digest("hex");
}
