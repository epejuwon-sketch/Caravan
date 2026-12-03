import { sql } from "drizzle-orm";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres, { type Sql } from "postgres";

import { ConfigurationError } from "@/lib/errors";
import { getEnv, getIntegerEnv } from "@/modules/config/env";

import * as schema from "./schema";

export type Database = PostgresJsDatabase<typeof schema>;

interface DatabaseState {
  readonly client: Sql;
  readonly db: Database;
}

// Next.js reloads modules in development; a module-scoped pool would leak a
// new connection set on every reload.
const globalForDatabase = globalThis as unknown as {
  __caravanDatabase: DatabaseState | undefined;
};

export function isDatabaseConfigured(): boolean {
  const url = getEnv("DATABASE_URL");
  return typeof url === "string" && url.length > 0;
}

function createState(): DatabaseState {
  const url = getEnv("DATABASE_URL");
  if (!url) {
    throw new ConfigurationError("DATABASE_URL is not configured. See .env.example.");
  }

  const client = postgres(url, {
    max: getIntegerEnv("DATABASE_POOL_MAX", 10),
    idle_timeout: 20,
    connect_timeout: 10,
    // Required for transaction-mode poolers and safe with plain PostgreSQL.
    prepare: false,
    onnotice: () => undefined,
  });

  return { client, db: drizzle(client, { schema }) };
}

export function getDatabase(): Database {
  globalForDatabase.__caravanDatabase ??= createState();
  return globalForDatabase.__caravanDatabase.db;
}

export function getSqlClient(): Sql {
  globalForDatabase.__caravanDatabase ??= createState();
  return globalForDatabase.__caravanDatabase.client;
}

export async function closeDatabase(): Promise<void> {
  const state = globalForDatabase.__caravanDatabase;
  if (!state) return;
  globalForDatabase.__caravanDatabase = undefined;
  await state.client.end({ timeout: 5 });
}

export interface DatabasePing {
  readonly ok: boolean;
  readonly latencyMs: number;
  readonly code?: string;
}

/**
 * Cheap liveness probe for the readiness endpoint. Never throws and never
 * returns the connection string.
 */
export async function pingDatabase(timeoutMs = 3000): Promise<DatabasePing> {
  const started = performance.now();
  const elapsed = (): number => Math.round(performance.now() - started);

  if (!isDatabaseConfigured()) {
    return { ok: false, latencyMs: 0, code: "NOT_CONFIGURED" };
  }

  try {
    const db = getDatabase();
    await Promise.race([
      db.execute(sql`select 1 as ok`),
      new Promise((_resolve, reject) => {
        setTimeout(() => reject(new Error("database ping timeout")), timeoutMs).unref?.();
      }),
    ]);
    return { ok: true, latencyMs: elapsed() };
  } catch (error) {
    return { ok: false, latencyMs: elapsed(), code: errorCode(error) };
  }
}

function errorCode(error: unknown): string {
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  if (error instanceof Error && error.message === "database ping timeout") {
    return "TIMEOUT";
  }
  return "UNKNOWN";
}
