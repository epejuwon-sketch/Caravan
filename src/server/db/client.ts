import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

export type Database = NodePgDatabase<typeof schema>;

export class DatabaseNotConfiguredError extends Error {
  constructor() {
    super('DATABASE_URL is not configured for this environment.');
    this.name = 'DatabaseNotConfiguredError';
  }
}

const globalForDb = globalThis as unknown as {
  __caravanPool?: Pool;
  __caravanDb?: Database;
};

export function isDatabaseConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const url = env.DATABASE_URL?.trim();
  return Boolean(url && /^postgres(ql)?:\/\//.test(url));
}

/**
 * Server-only singleton accessor. Callers must treat a thrown
 * `DatabaseNotConfiguredError` as a deployment configuration issue, not as an
 * empty result set.
 */
export function getDb(env: Record<string, string | undefined> = process.env): Database {
  if (!isDatabaseConfigured(env)) {
    throw new DatabaseNotConfiguredError();
  }

  if (globalForDb.__caravanDb) {
    return globalForDb.__caravanDb;
  }

  const pool = new Pool({
    connectionString: env.DATABASE_URL,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    ssl: env.DATABASE_SSL === 'require' ? { rejectUnauthorized: true } : undefined,
  });

  const db = drizzle(pool, { schema });

  // Cache on globalThis in every environment. Without this, production builds
  // create a fresh pool per call and leak connections until Postgres refuses them.
  globalForDb.__caravanPool = pool;
  globalForDb.__caravanDb = db;

  return db;
}

/**
 * Installs a database for route-level tests, which exercise the real handler and
 * the real `getDb()` call rather than a service function. It refuses to run in
 * production so the seam cannot be reached by a deployed request path.
 */
export function setDbForTests(db: unknown): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('setDbForTests is not available in production.');
  }
  if (db === null) {
    delete globalForDb.__caravanDb;
    return;
  }
  globalForDb.__caravanDb = db as Database;
}

export async function closeDb(): Promise<void> {
  const pool = globalForDb.__caravanPool;
  if (pool) {
    await pool.end();
    delete globalForDb.__caravanPool;
    delete globalForDb.__caravanDb;
  }
}
