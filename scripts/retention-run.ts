import "./load-env";

/**
 * Runs the retention job.
 *
 *   npm run retention:run            # dry run, no changes
 *   npm run retention:run -- --apply --confirm
 *
 * `--apply` without `--confirm` is refused, so a scheduled invocation cannot
 * delete anything by accident. Automatic scheduling is NOT CONFIGURED.
 */
import {
  closeDatabase,
  getDatabase,
  isDatabaseConfigured,
} from "@/modules/database/client";
import { runRetention } from "@/modules/retention/service";

async function main(): Promise<void> {
  if (!isDatabaseConfigured()) {
    console.log(JSON.stringify({ event: "retention_run", state: "NOT_CONFIGURED" }));
    process.exitCode = 1;
    return;
  }

  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  if (apply && !args.includes("--confirm")) {
    console.error(
      JSON.stringify({
        event: "retention_run_refused",
        message: "Pass --confirm with --apply to delete expired records.",
      }),
    );
    process.exitCode = 2;
    return;
  }

  const categoryArg = args.find((arg) => arg.startsWith("--category="));
  const categories = categoryArg ? categoryArg.split("=")[1]?.split(",") : undefined;

  const result = await runRetention(getDatabase(), {
    mode: apply ? "apply" : "dry_run",
    ...(categories ? { categories } : {}),
  });
  console.log(JSON.stringify({ event: "retention_run", ...result }, null, 2));
}

main()
  .catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: "retention_run_failed",
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
