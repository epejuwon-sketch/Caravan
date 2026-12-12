import { sql } from 'drizzle-orm';
import { getDb, isDatabaseConfigured } from '@/server/db/client';

export const dynamic = 'force-dynamic';

type DatabaseState = 'ok' | 'unconfigured' | 'unavailable';

/**
 * Liveness and readiness for a load balancer or uptime monitor.
 *
 * Deliberately unauthenticated and deliberately quiet: it reports whether the
 * process answers and whether the database it was told to use responds. It does
 * not name the database, the host, the build or any credential, so an anonymous
 * caller learns nothing beyond the two facts a probe needs.
 *
 * A configured database that does not answer is a 503, so traffic stops going to
 * an instance that cannot serve. An unconfigured database is a 200: the app is
 * designed to run honestly without one.
 */
async function databaseState(): Promise<DatabaseState> {
  if (!isDatabaseConfigured()) return 'unconfigured';
  try {
    await getDb().execute(sql`select 1`);
    return 'ok';
  } catch {
    return 'unavailable';
  }
}

export async function GET(): Promise<Response> {
  const database = await databaseState();
  const healthy = database !== 'unavailable';
  const body = {
    status: healthy ? 'ok' : 'unavailable',
    checks: { database },
  };
  return new Response(JSON.stringify(body), {
    status: healthy ? 200 : 503,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}
