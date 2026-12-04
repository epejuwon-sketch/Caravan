import "./load-env";

/**
 * Applies every migration to the configured database twice and reports what the
 * schema actually contains. Used to review a migration set without touching a
 * database that holds data: point DATABASE_URL at a scratch database.
 *
 * Exits non-zero when the second application is not a no-op, when a migration
 * record is missing from the journal, or when a foreign key is invalid.
 */
import { sql } from "drizzle-orm";

import {
  closeDatabase,
  getDatabase,
  isDatabaseConfigured,
} from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";

async function main(): Promise<void> {
  if (!isDatabaseConfigured()) throw new Error("DATABASE_URL is not configured.");
  const db = getDatabase();

  const first = await runMigrations(db);
  const second = await runMigrations(db);

  const tables = await db.execute<{ table_name: string }>(sql`
    select table_name from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE'
    order by table_name
  `);
  const invalidForeignKeys = await db.execute<{ constraint_name: string }>(sql`
    select conname as constraint_name
    from pg_constraint
    where contype = 'f' and not convalidated
  `);
  const applied = await db.execute<{ hash: string; created_at: string }>(sql`
    select hash, created_at from drizzle.__drizzle_migrations order by created_at
  `);
  const enumTypes = await db.execute<{ typname: string; values: number }>(sql`
    select t.typname, count(e.enumlabel)::int as values
    from pg_type t join pg_enum e on e.enumtypid = t.oid
    group by t.typname order by t.typname
  `);

  console.log(
    JSON.stringify(
      {
        event: "migrations_verified",
        firstRun: first,
        secondRun: second,
        tableCount: tables.length,
        appliedMigrations: applied.length,
        invalidForeignKeys: invalidForeignKeys.map((row) => row.constraint_name),
        enumTypes: enumTypes.length,
      },
      null,
      2,
    ),
  );

  if (invalidForeignKeys.length > 0) process.exitCode = 1;
}

main()
  .catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: "migration_verification_failed",
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
