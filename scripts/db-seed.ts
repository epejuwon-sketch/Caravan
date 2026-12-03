import "./load-env";

/**
 * Seeds reference data only (currencies, countries, regions, vocabularies).
 * Idempotent: running it twice leaves the same rows.
 *
 * Production requires ALLOW_PROD_SEED=true because the script writes to the
 * configured database; it never creates domain records.
 */
import {
  closeDatabase,
  getDatabase,
  isDatabaseConfigured,
} from "@/modules/database/client";
import { seedReferenceData } from "@/modules/database/seed/reference-data";

async function main(): Promise<void> {
  const nodeEnv = process.env.NODE_ENV ?? "development";
  if (nodeEnv === "production" && process.env.ALLOW_PROD_SEED !== "true") {
    throw new Error("Refusing to seed production without ALLOW_PROD_SEED=true.");
  }
  if (!isDatabaseConfigured()) {
    throw new Error("DATABASE_URL is not configured.");
  }

  const counts = await seedReferenceData(getDatabase());
  console.log(JSON.stringify({ event: "seed", counts }, null, 2));
}

main()
  .catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: "seed_failed",
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
