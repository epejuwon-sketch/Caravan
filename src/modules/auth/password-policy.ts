/**
 * Password policy. Kept free of server-only imports so the same rules run in
 * the browser (instant feedback) and on the server (authoritative check).
 */

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

// A short denylist of passwords common in breach corpora. A real breach check
// needs a k-anonymity API, which is not configured; this list is a stopgap.
const COMMON_PASSWORDS = new Set([
  "passwordpassword",
  "password1234",
  "123456789012",
  "qwertyuiop12",
  "letmein12345",
  "iloveyou1234",
  "adminadmin12",
  "welcome12345",
  "changeme1234",
  "caravan12345",
]);

export interface PasswordPolicyContext {
  readonly email?: string | undefined;
  readonly displayName?: string | null | undefined;
}

/**
 * Returns a human-readable problem, or null when the password is acceptable.
 * Length is the only complexity rule: composition rules push users towards
 * predictable substitutions without adding real strength.
 */
export function validatePasswordPolicy(
  password: string,
  context: PasswordPolicyContext = {},
): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Use at least ${PASSWORD_MIN_LENGTH} characters.`;
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return `Use no more than ${PASSWORD_MAX_LENGTH} characters.`;
  }
  if (!/\S/.test(password)) {
    return "The password cannot be only spaces.";
  }
  if (COMMON_PASSWORDS.has(password.toLowerCase())) {
    return "That password is too common. Choose something less predictable.";
  }

  const emailLocal = context.email?.split("@")[0]?.toLowerCase();
  if (
    emailLocal &&
    emailLocal.length >= 4 &&
    password.toLowerCase().includes(emailLocal)
  ) {
    return "The password must not contain your email address.";
  }
  const name = context.displayName?.trim().toLowerCase();
  if (name && name.length >= 4 && password.toLowerCase().includes(name)) {
    return "The password must not contain your name.";
  }
  return null;
}
