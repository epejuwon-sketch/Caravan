import type { Database } from "./client";

export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * Thin wrapper so call sites do not depend on the Drizzle transaction type
 * directly, and so nested transaction behaviour has one documented entry
 * point.
 */
export async function withTransaction<T>(
  db: Database,
  work: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => work(tx));
}
