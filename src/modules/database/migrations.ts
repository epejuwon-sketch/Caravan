import { readFile } from "node:fs/promises";
import path from "node:path";

import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";

import { postgresErrorCode } from "./errors";
import type { Database } from "./client";

export const MIGRATIONS_FOLDER = path.join(process.cwd(), "drizzle");
const MIGRATIONS_SCHEMA = "drizzle";
const MIGRATIONS_TABLE = "__drizzle_migrations";

export type MigrationState = "UP_TO_DATE" | "PENDING" | "UNKNOWN" | "FAILED";

export interface MigrationStatus {
  readonly state: MigrationState;
  readonly applied: number | null;
  readonly expected: number | null;
  readonly detail?: string;
}

/**
 * drizzle-kit stamps each journal entry with the wall clock, so an entry
 * generated after a hand-edited one can carry an earlier timestamp. The
 * migrator then treats it as already applied and skips it without an error,
 * leaving the schema silently behind the code. Refuse to run in that state.
 */
async function assertJournalOrdered(): Promise<void> {
  let entries: { idx?: number; when?: number }[];
  try {
    const raw = await readFile(
      path.join(MIGRATIONS_FOLDER, "meta", "_journal.json"),
      "utf8",
    );
    entries =
      (JSON.parse(raw) as { entries?: { idx?: number; when?: number }[] }).entries ?? [];
  } catch {
    return;
  }
  for (let index = 1; index < entries.length; index += 1) {
    const previous = entries[index - 1];
    const current = entries[index];
    if ((current?.when ?? 0) <= (previous?.when ?? 0)) {
      throw new MigrationGuardError(
        `Migration journal is out of order at entry ${current?.idx ?? index}: ` +
          `"when" ${current?.when} does not follow ${previous?.when}. ` +
          "The migrator would skip it silently; correct the journal before running.",
      );
    }
  }
}

export async function runMigrations(db: Database): Promise<void> {
  await assertJournalOrdered();
  await migrate(db, {
    migrationsFolder: MIGRATIONS_FOLDER,
    migrationsSchema: MIGRATIONS_SCHEMA,
    migrationsTable: MIGRATIONS_TABLE,
  });
}

async function expectedMigrationCount(): Promise<number | null> {
  try {
    const journalPath = path.join(MIGRATIONS_FOLDER, "meta", "_journal.json");
    const raw = await readFile(journalPath, "utf8");
    const parsed = JSON.parse(raw) as { entries?: unknown[] };
    return Array.isArray(parsed.entries) ? parsed.entries.length : null;
  } catch {
    return null;
  }
}

function firstRow<T>(result: unknown): T | undefined {
  if (Array.isArray(result)) return result[0] as T | undefined;
  if (result && typeof result === "object" && "rows" in result) {
    const rows = (result as { rows?: unknown[] }).rows;
    if (Array.isArray(rows)) return rows[0] as T | undefined;
  }
  return undefined;
}

async function appliedMigrationCount(db: Database): Promise<number | null> {
  try {
    const result = await db.execute(
      sql`select count(*)::int as count from drizzle.__drizzle_migrations`,
    );
    const row = firstRow<{ count: number | string }>(result);
    if (!row) return 0;
    const count = Number(row.count);
    return Number.isFinite(count) ? count : 0;
  } catch (error) {
    // Before the first migration neither the tracking schema (3F000) nor the
    // tracking table (42P01) exists.
    const code = postgresErrorCode(error);
    if (code === "42P01" || code === "3F000") return 0;
    throw error;
  }
}

/**
 * Compares the checked-in migration journal with the applied rows. A missing
 * journal (for example in a stripped runtime image) is reported as UNKNOWN
 * rather than silently claiming the schema is current.
 */
export async function getMigrationStatus(db: Database): Promise<MigrationStatus> {
  const expected = await expectedMigrationCount();
  try {
    const applied = await appliedMigrationCount(db);
    if (expected === null || applied === null) {
      return { state: "UNKNOWN", applied, expected };
    }
    if (applied < expected) {
      return {
        state: "PENDING",
        applied,
        expected,
        detail: `${expected - applied} migration(s) not applied`,
      };
    }
    if (applied > expected) {
      return {
        state: "UNKNOWN",
        applied,
        expected,
        detail: "Database has more migrations than this build",
      };
    }
    return { state: "UP_TO_DATE", applied, expected };
  } catch (error) {
    return {
      state: "FAILED",
      applied: null,
      expected,
      detail: postgresErrorCode(error) ?? "migration status query failed",
    };
  }
}

export class MigrationGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MigrationGuardError";
  }
}

/**
 * Destructive or production migrations never run implicitly. The script must
 * pass the second confirmation flag as well as NODE_ENV=production.
 */
export function assertMigrationAllowed(input: {
  nodeEnv: string;
  allowProductionMigration: boolean;
}): void {
  if (input.nodeEnv === "production" && input.allowProductionMigration !== true) {
    throw new MigrationGuardError(
      "Refusing to migrate in production without ALLOW_PROD_MIGRATION=true. " +
        "Run the reviewed migration through your deployment pipeline instead.",
    );
  }
}
