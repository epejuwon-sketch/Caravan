import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { AppError } from "@/lib/errors";
import { getEnv } from "@/modules/config/env";

/**
 * AES-256-GCM for secrets that must be replayed (TOTP seeds). A missing or
 * malformed key refuses the operation instead of falling back to plaintext.
 */

const ALGORITHM = "aes-256-gcm";

function key(): Buffer {
  const raw = getEnv("MFA_ENCRYPTION_KEY");
  if (!raw) {
    throw new AppError(
      "MFA is not configured on this deployment (MFA_ENCRYPTION_KEY is missing).",
      { code: "NOT_CONFIGURED" },
    );
  }
  const decoded = Buffer.from(raw, "base64");
  if (decoded.length !== 32) {
    throw new AppError("MFA_ENCRYPTION_KEY must be 32 bytes encoded as base64.", {
      code: "CONFIGURATION_ERROR",
    });
  }
  return decoded;
}

export interface SealedSecret {
  readonly ciphertext: string;
  readonly iv: string;
  readonly tag: string;
}

export function sealSecret(plaintext: string): SealedSecret {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, key(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}

export function openSecret(sealed: SealedSecret): string {
  const decipher = createDecipheriv(ALGORITHM, key(), Buffer.from(sealed.iv, "base64"));
  decipher.setAuthTag(Buffer.from(sealed.tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(sealed.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

/** True when a key is present and the right length; never returns the key. */
export function isMfaConfigured(): boolean {
  const raw = getEnv("MFA_ENCRYPTION_KEY");
  if (!raw) return false;
  return Buffer.from(raw, "base64").length === 32;
}
