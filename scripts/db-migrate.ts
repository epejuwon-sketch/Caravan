import "./load-env";

/**
 * Applies pending migrations to DATABASE_URL.
 *
 * Production is guarded twice: NODE_ENV must be production *and*
 * ALLOW_PROD_MIGRATION must be "true". Normal deployments should run the
 * reviewed migration as an explicit pipeline step, not implicitly on boot.
 */
import {
  closeDatabase,
  getDatabase,
  isDatabaseConfigured,
} from "@/modules/database/client";
import {
  assertMigrationAllowed,
  getMigrationStatus,
  runMigrations,
} from "@/modules/database/migrations";

async function main(): Promise<void> {
  assertMigrationAllowed({
    nodeEnv: process.env.NODE_ENV ?? "development",
    allowProductionMigration: process.env.ALLOW_PROD_MIGRATION === "true",
  });

  if (!isDatabaseConfigured()) {
    throw new Error("DATABASE_URL is not configured.");
  }

  const db = getDatabase();
  const before = await getMigrationStatus(db);
  await runMigrations(db);
  const after = await getMigrationStatus(db);

  console.log(JSON.stringify({ event: "migrate", before, after }, null, 2));

  if (after.state !== "UP_TO_DATE") {
    throw new Error(`Migration finished in state ${after.state}.`);
  }
}

main()
  .catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: "migrate_failed",
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
