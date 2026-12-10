import { describe, expect, it } from 'vitest';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  hashPassword,
  simulatePasswordVerification,
  validatePassword,
  verifyPassword,
} from '@/modules/identity/password';

describe('password hashing', () => {
  it('produces an Argon2id hash, never the password itself', async () => {
    const password = 'correct horse battery staple';
    const hash = await hashPassword(password);

    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(hash).not.toContain(password);
    expect(hash.length).toBeGreaterThan(50);
  });

  it('verifies the right password and rejects a wrong one', async () => {
    const hash = await hashPassword('another-long-password');
    await expect(verifyPassword(hash, 'another-long-password')).resolves.toBe(true);
    await expect(verifyPassword(hash, 'another-long-passwore')).resolves.toBe(false);
  });

  it('salts each hash so identical passwords differ', async () => {
    const [first, second] = await Promise.all([
      hashPassword('identical-password-1'),
      hashPassword('identical-password-1'),
    ]);
    expect(first).not.toBe(second);
  });

  it('returns false for malformed hashes instead of throwing', async () => {
    await expect(verifyPassword('not-a-hash', 'anything')).resolves.toBe(false);
    await expect(verifyPassword('', '')).resolves.toBe(false);
  });

  it('spends comparable time when no account exists', async () => {
    await expect(simulatePasswordVerification('some-password')).resolves.toBeUndefined();
  });
});

describe('password policy', () => {
  it('rejects short passwords', () => {
    const problems = validatePassword('short');
    expect(problems.join(' ')).toMatch(/at least 12 characters/i);
  });

  it('accepts a long passphrase', () => {
    expect(validatePassword('a long passphrase with spaces')).toEqual([]);
  });

  it('rejects passwords longer than the maximum', () => {
    const problems = validatePassword('a'.repeat(PASSWORD_MAX_LENGTH + 1));
    expect(problems.join(' ')).toMatch(/no more than/i);
  });

  it('rejects obvious passwords and repeated characters', () => {
    expect(validatePassword('passwordpassword')).not.toEqual([]);
    expect(validatePassword('aaaaaaaaaaaaaaaa')).not.toEqual([]);
  });

  it('rejects passwords containing the email or display name', () => {
    const problems = validatePassword('my-email-is-ada@example.com', ['ada@example.com']);
    expect(problems.join(' ')).toMatch(/name or email/i);
  });

  it('uses a minimum length of at least 12', () => {
    expect(PASSWORD_MIN_LENGTH).toBeGreaterThanOrEqual(12);
  });
});
