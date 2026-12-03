import "./load-env";

/**
 * Destroys and rebuilds the local development database.
 *
 * Three independent guards: CONFIRM_DB_RESET=reset, NODE_ENV must not be
 * production, and the database name must end with _dev or _test. This script
 * exists so developers never hand-run DROP SCHEMA against the wrong database.
 */
import {
  closeDatabase,
  getDatabase,
  getSqlClient,
  isDatabaseConfigured,
} from "@/modules/database/client";
import { getMigrationStatus, runMigrations } from "@/modules/database/migrations";

function guard(): void {
  if (process.env.CONFIRM_DB_RESET !== "reset") {
    throw new Error("Refusing to reset: set CONFIRM_DB_RESET=reset.");
  }
  if ((process.env.NODE_ENV ?? "development") === "production") {
    throw new Error("Refusing to reset: NODE_ENV is production.");
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Refusing to reset: DATABASE_URL is not configured.");
  const name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
  if (!name.endsWith("_dev") && !name.endsWith("_test")) {
    throw new Error(
      `Refusing to reset database "${name}": name must end with _dev or _test.`,
    );
  }
}

async function main(): Promise<void> {
  guard();
  if (!isDatabaseConfigured()) throw new Error("DATABASE_URL is not configured.");

  const client = getSqlClient();
  await client.unsafe("drop schema if exists public cascade");
  await client.unsafe("drop schema if exists drizzle cascade");
  await client.unsafe("create schema public");

  const db = getDatabase();
  await runMigrations(db);
  const status = await getMigrationStatus(db);
  console.log(JSON.stringify({ event: "db_reset", migrations: status }, null, 2));
  if (status.state !== "UP_TO_DATE") process.exitCode = 1;
}

main()
  .catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: "db_reset_failed",
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
