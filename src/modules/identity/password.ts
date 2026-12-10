import { hash, verify } from '@node-rs/argon2';

/**
 * Password hashing uses Argon2id with the OWASP baseline parameters
 * (19 MiB memory, 2 iterations, 1 lane). The encoded hash carries its own
 * parameters, so raising them later stays backwards compatible.
 */
// @node-rs/argon2 defaults to Argon2id; the encoded hash starts with $argon2id$.
const ARGON2_OPTIONS = {
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

/** Short deny-list of passwords that pass the length rule but are still predictable. */
const OBVIOUS_PASSWORDS = new Set([
  'passwordpassword',
  'password1234',
  'qwertyuiop12',
  'letmeinletmein',
  'administrator1',
  'caravancaravan',
  '123456789012',
  'iloveyou1234',
]);

export function validatePassword(password: string, context: string[] = []): string[] {
  const problems: string[] = [];

  if (password.length < PASSWORD_MIN_LENGTH) {
    problems.push(`Use at least ${PASSWORD_MIN_LENGTH} characters.`);
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    problems.push(`Use no more than ${PASSWORD_MAX_LENGTH} characters.`);
  }
  if (password.trim().length === 0) {
    problems.push('Enter a password.');
  }
  if (OBVIOUS_PASSWORDS.has(password.toLowerCase())) {
    problems.push('Choose a password that is harder to guess.');
  }
  if (/^(.)\1+$/.test(password)) {
    problems.push('Choose a password that is not a single repeated character.');
  }

  const lowered = password.toLowerCase();
  for (const value of context) {
    const trimmed = value.trim().toLowerCase();
    if (trimmed.length >= 4 && lowered.includes(trimmed)) {
      problems.push('Do not include your name or email address in your password.');
      break;
    }
  }

  return problems;
}

export async function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

/** Returns false for malformed hashes instead of throwing, so bad rows cannot break sign-in. */
export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password, ARGON2_OPTIONS);
  } catch {
    return false;
  }
}

/**
 * Spends comparable time when no account exists, so response timing does not
 * reveal whether an email address is registered.
 */
export async function simulatePasswordVerification(password: string): Promise<void> {
  await hashPassword(password.slice(0, PASSWORD_MAX_LENGTH));
}
