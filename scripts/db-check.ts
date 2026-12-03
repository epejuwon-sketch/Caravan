import "./load-env";

/**
 * Verifies database connectivity and reports server facts that are safe to
 * print (version, current database, migration state). Never prints the
 * connection string.
 */
import {
  closeDatabase,
  getDatabase,
  getSqlClient,
  isDatabaseConfigured,
  pingDatabase,
} from "@/modules/database/client";
import { getMigrationStatus } from "@/modules/database/migrations";

async function main(): Promise<void> {
  if (!isDatabaseConfigured()) {
    console.log(JSON.stringify({ event: "db_check", state: "NOT_CONFIGURED" }));
    process.exitCode = 1;
    return;
  }

  const ping = await pingDatabase();
  if (!ping.ok) {
    console.log(
      JSON.stringify({ event: "db_check", state: "UNAVAILABLE", code: ping.code }),
    );
    process.exitCode = 1;
    return;
  }

  const client = getSqlClient();
  const rows = await client<{ version: string; database: string }[]>`
    select version() as version, current_database() as database
  `;
  const row = rows[0];
  const migrations = await getMigrationStatus(getDatabase());

  console.log(
    JSON.stringify(
      {
        event: "db_check",
        state: "READY",
        latencyMs: ping.latencyMs,
        server: row?.version.split(" ").slice(0, 2).join(" ") ?? "unknown",
        database: row?.database ?? "unknown",
        migrations,
      },
      null,
      2,
    ),
  );

  if (migrations.state !== "UP_TO_DATE") process.exitCode = 1;
}

main()
  .catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: "db_check_failed",
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
