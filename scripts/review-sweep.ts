import "./load-env";

/**
 * Runs the review maintenance sweeps from the command line.
 *
 *   npm run review:sweep
 *
 * Classifies unassessed discovery changes, demotes records whose source changed
 * materially, and opens recheck tasks for overdue or unreachable sources. It
 * never verifies, publishes or withdraws anything.
 */
import {
  closeDatabase,
  getDatabase,
  isDatabaseConfigured,
} from "@/modules/database/client";
import { sweepMaterialChanges } from "@/modules/review/changes";
import { sweepSourceFreshness } from "@/modules/review/freshness";

async function main(): Promise<void> {
  if (!isDatabaseConfigured()) {
    console.log(JSON.stringify({ event: "review_sweep", state: "NOT_CONFIGURED" }));
    process.exitCode = 1;
    return;
  }

  const db = getDatabase();
  const changes = await sweepMaterialChanges(db);
  const freshness = await sweepSourceFreshness(db);

  console.log(JSON.stringify({ event: "review_sweep", changes, freshness }, null, 2));
}

main()
  .catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: "review_sweep_failed",
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
