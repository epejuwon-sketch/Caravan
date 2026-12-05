import "./load-env";

/**
 * Seeds the global funding source registry.
 *
 * Sources are registered as `discovered`: inert until a person completes the
 * terms-of-use and robots review and activates them. Re-running is safe; an
 * existing row keeps its operator-set status.
 */
import {
  closeDatabase,
  getDatabase,
  isDatabaseConfigured,
} from "@/modules/database/client";
import { systemContext } from "@/modules/auth/access";
import { seedGlobalFundingSources } from "@/modules/discovery/global-sources";

async function main(): Promise<void> {
  if (
    (process.env.NODE_ENV ?? "development") === "production" &&
    process.env.ALLOW_PROD_SEED !== "true"
  ) {
    throw new Error("Refusing to seed production without ALLOW_PROD_SEED=true.");
  }
  if (!isDatabaseConfigured()) throw new Error("DATABASE_URL is not configured.");

  const result = await seedGlobalFundingSources(
    getDatabase(),
    systemContext("admin_console"),
  );
  console.log(
    JSON.stringify(
      {
        event: "seed_global_sources",
        registered: result.registered.length,
        skipped: result.skipped.length,
        failures: result.failures,
      },
      null,
      2,
    ),
  );
  if (result.failures.length > 0) process.exitCode = 1;
}

main()
  .catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: "seed_global_sources_failed",
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
