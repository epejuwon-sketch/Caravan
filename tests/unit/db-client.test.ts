import { afterEach, describe, expect, it } from 'vitest';
import { closeDb, getDb, isDatabaseConfigured } from '@/server/db/client';

const ENV = { DATABASE_URL: 'postgresql://user:pass@127.0.0.1:5432/caravan_test' };

afterEach(async () => {
  await closeDb();
});

describe('database client', () => {
  it('reuses one pool instead of creating a pool per call', async () => {
    const first = getDb(ENV);
    const second = getDb(ENV);
    expect(second).toBe(first);
  });

  it('replaces the pool after it is closed', async () => {
    const first = getDb(ENV);
    await closeDb();
    const second = getDb(ENV);
    expect(second).not.toBe(first);
  });

  it('refuses to run without a postgres URL', () => {
    expect(isDatabaseConfigured({})).toBe(false);
    expect(isDatabaseConfigured({ DATABASE_URL: 'mysql://nope' })).toBe(false);
    expect(isDatabaseConfigured({ DATABASE_URL: 'postgresql://ok' })).toBe(true);
    expect(() => getDb({})).toThrow(/DATABASE_URL/);
  });
});
