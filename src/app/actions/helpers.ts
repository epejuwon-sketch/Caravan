import { DatabaseNotConfiguredError, getDb } from '@/server/db/client';
import type { AppDatabase } from '@/server/db/types';
import { CSRF_FIELD_NAME } from '@/modules/identity/constants';
import { readCsrfToken } from '@/modules/identity/cookies';
import { assertCsrfToken } from '@/modules/identity/csrf';
import type { ActionResult } from '@/modules/identity/current-user';

/** Returns an error result when the double-submit token is missing or wrong. */
export async function guardCsrf(formData: FormData): Promise<ActionResult | null> {
  try {
    assertCsrfToken(formData.get(CSRF_FIELD_NAME), await readCsrfToken());
    return null;
  } catch {
    return {
      status: 'error',
      message: 'This form expired. Reload the page and try again.',
    };
  }
}

export function field(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value : '';
}

export function values(formData: FormData, keys: readonly string[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const key of keys) {
    result[key] = field(formData, key);
  }
  return result;
}

/** Returns null when the environment has no database, so actions can answer honestly. */
export function tryGetDb(): AppDatabase | null {
  try {
    return getDb();
  } catch (error) {
    if (error instanceof DatabaseNotConfiguredError) {
      return null;
    }
    throw error;
  }
}

export const DATABASE_UNAVAILABLE_RESULT: ActionResult = {
  status: 'error',
  message: 'Accounts are unavailable because this environment has no database configured.',
};
