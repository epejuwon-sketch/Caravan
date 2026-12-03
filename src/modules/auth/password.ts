import "server-only";

import { hash, verify } from "@node-rs/argon2";

import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  validatePasswordPolicy,
} from "./password-policy";

/**
 * Password hashing. Argon2id with OWASP-recommended parameters (19 MiB, t=2,
 * p=1). The parameters are embedded in the hash, so raising them later only
 * affects new hashes and needs no migration.
 */

// @node-rs/argon2 exposes `Algorithm` as an ambient const enum, which
// `isolatedModules` cannot consume. 2 is Argon2id in the underlying binding.
const ARGON2ID = 2;

const ARGON2_OPTIONS = {
  algorithm: ARGON2ID,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

/**
 * Verified against when no account matches, so an unknown address costs the
 * same as a wrong password. Generated once from a value that is not a real
 * password and never used for authentication.
 */
const DUMMY_HASH =
  "$argon2id$v=19$m=19456,t=2,p=1$MTNZJqw3OdfIrRyiDOZ6og$kRQn1DvRLgGCLvhYPefjF7ri9G0dovP8Us3iP/anycQ";

export { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, validatePasswordPolicy };

export async function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword(
  passwordHash: string,
  password: string,
): Promise<boolean> {
  try {
    return await verify(passwordHash, password, ARGON2_OPTIONS);
  } catch {
    return false;
  }
}

/** Burns the same work as a real verification for unknown accounts. */
export async function spendDummyVerification(password: string): Promise<void> {
  await verifyPassword(DUMMY_HASH, password);
}
