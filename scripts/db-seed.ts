import "./load-env";

/**
 * Seeds reference data (currencies, countries, regions, vocabularies) and the
 * commercial plan catalogue.
 *
 * Idempotent: running it twice leaves the same rows. Plans are seeded as
 * proposals: paid plans stay `draft` and every price stays `draft`, so seeding
 * can never put a plan on sale.
 *
 * Production requires ALLOW_PROD_SEED=true because the script writes to the
 * configured database; it never creates customer records.
 */
import {
  closeDatabase,
  getDatabase,
  isDatabaseConfigured,
} from "@/modules/database/client";
import { seedCommercialCatalogue } from "@/modules/commercial/plans/service";
import { seedReferenceData } from "@/modules/database/seed/reference-data";

async function main(): Promise<void> {
  const nodeEnv = process.env.NODE_ENV ?? "development";
  if (nodeEnv === "production" && process.env.ALLOW_PROD_SEED !== "true") {
    throw new Error("Refusing to seed production without ALLOW_PROD_SEED=true.");
  }
  if (!isDatabaseConfigured()) {
    throw new Error("DATABASE_URL is not configured.");
  }

  const db = getDatabase();
  const counts = await seedReferenceData(db);
  const commercial = await seedCommercialCatalogue(db);
  console.log(JSON.stringify({ event: "seed", counts, commercial }, null, 2));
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
