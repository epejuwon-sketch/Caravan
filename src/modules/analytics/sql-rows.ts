import type { SQL } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';

/**
 * Rows from a hand-written query, with one shape for both drivers. The typed
 * `execute` overload is not available on the shared `AppDatabase` type, so the
 * cast is local to this helper instead of repeated at every call site.
 */
export async function rawRows<T>(db: AppDatabase, query: SQL): Promise<T[]> {
  const result = (await db.execute(query)) as { rows?: T[] } | T[];
  return Array.isArray(result) ? result : (result.rows ?? []);
}
