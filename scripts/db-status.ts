import "./load-env";

/**
 * Reports migration state without changing anything.
 * Exit code 1 when migrations are pending, failed or unknown.
 */
import {
  closeDatabase,
  getDatabase,
  isDatabaseConfigured,
} from "@/modules/database/client";
import { getMigrationStatus } from "@/modules/database/migrations";

async function main(): Promise<void> {
  if (!isDatabaseConfigured()) {
    console.log(JSON.stringify({ event: "db_status", state: "NOT_CONFIGURED" }));
    process.exitCode = 1;
    return;
  }

  const status = await getMigrationStatus(getDatabase());
  console.log(JSON.stringify({ event: "db_status", ...status }, null, 2));
  if (status.state !== "UP_TO_DATE") process.exitCode = 1;
}

main()
  .catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: "db_status_failed",
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
