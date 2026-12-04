import "./load-env";

/**
 * Creates clearly labelled browser-test fixtures in a scratch database.
 *
 * These rows are NOT funding opportunities. They exist only so Playwright can
 * exercise the catalogue filters against real persisted records. Every title is
 * prefixed "E2E Fixture" and every provider is named as a fixture, so a human
 * reading the catalogue cannot mistake them for live data.
 *
 * Refuses to run unless E2E_FIXTURES_ALLOWED=1, and refuses outright when
 * NODE_ENV=production, so a stray invocation cannot seed a live database.
 */
import { sql } from "drizzle-orm";

import {
  closeDatabase,
  getDatabase,
  isDatabaseConfigured,
} from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import { seedCommercialCatalogue } from "@/modules/commercial/plans/service";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import * as repo from "@/modules/database/repositories";
import { systemContext } from "@/modules/auth/access";
import { users } from "@/modules/database/schema";

const SYSTEM = systemContext("admin_console");

interface Fixture {
  readonly slug: string;
  readonly title: string;
  readonly type: "grant" | "loan" | "equity_investment" | "prize";
  readonly instrument: "grant" | "loan" | "equity_investment" | "prize";
  readonly provider: string;
  readonly amountMinor: number;
}

const FIXTURES: readonly Fixture[] = [
  {
    slug: "e2e-fixture-grant",
    title: "E2E Fixture Grant for Community Enterprises",
    type: "grant",
    instrument: "grant",
    provider: "E2E Fixture Funder (not a real funder)",
    amountMinor: 5_000_000_00,
  },
  {
    slug: "e2e-fixture-loan",
    title: "E2E Fixture Working Capital Loan",
    type: "loan",
    instrument: "loan",
    provider: "E2E Fixture Lender (not a real lender)",
    amountMinor: 20_000_000_00,
  },
  {
    slug: "e2e-fixture-equity",
    title: "E2E Fixture Equity Investment Programme",
    type: "equity_investment",
    instrument: "equity_investment",
    provider: "E2E Fixture Investor (not a real investor)",
    amountMinor: 50_000_000_00,
  },
];

async function ensureReviewer(): Promise<string> {
  const db = getDatabase();
  const [user] = await db
    .insert(users)
    .values({
      email: "fixtures@caravan.test",
      emailNormalized: "fixtures@caravan.test",
      displayName: "Fixture Reviewer",
      emailVerifiedAt: new Date(),
    })
    .onConflictDoNothing()
    .returning();
  if (user) return user.id;
  const rows = await db.execute<{ id: string }>(
    sql`select id from users where email_normalized = 'fixtures@caravan.test'`,
  );
  return rows[0]!.id;
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to create fixtures with NODE_ENV=production.");
  }
  if (process.env.E2E_FIXTURES_ALLOWED !== "1") {
    throw new Error("Set E2E_FIXTURES_ALLOWED=1 to confirm this database is scratch.");
  }
  if (!isDatabaseConfigured()) throw new Error("DATABASE_URL is not configured.");

  const db = getDatabase();
  await runMigrations(db);
  await seedReferenceData(db);
  await seedCommercialCatalogue(db);
  const reviewerId = await ensureReviewer();

  const created: string[] = [];
  for (const fixture of FIXTURES) {
    const providerSlug = `e2e-fixture-provider-${fixture.type.replace(/_/g, "-")}`;
    const provider =
      (await repo.findProviderBySlug(db, SYSTEM, providerSlug)) ??
      (await repo.createProvider(db, SYSTEM, {
        slug: providerSlug,
        officialName: fixture.provider,
        providerTypeSlug: "foundation",
        officialWebsiteUrl: "https://fixtures.invalid/",
        countryCode: "NG",
      }));

    const existing = await repo.findOpportunityBySlug(db, SYSTEM, fixture.slug);
    if (existing) {
      created.push(`${fixture.slug}: exists`);
      continue;
    }

    const draft = await repo.createOpportunity(db, SYSTEM, {
      slug: fixture.slug,
      title: fixture.title,
      summary: "Browser-test fixture. Not a real funding opportunity.",
      description:
        "This record exists so automated browser tests can exercise filters. It is not a funding opportunity and must never be published outside a test database.",
      providerId: provider.id,
      opportunityType: fixture.type,
      financialInstrument: fixture.instrument,
      fundingMinMinor: fixture.amountMinor,
      fundingMaxMinor: fixture.amountMinor,
      currencyCode: "NGN",
      closesAt: new Date("2030-12-31T23:59:59Z"),
    });

    const source = await repo.addSource(db, SYSTEM, {
      opportunityId: draft.id,
      sourceUrl: `https://fixtures.invalid/${fixture.slug}`,
      sourceTitle: "Fixture page (not a real source)",
      sourceType: "provider_page",
    });
    await repo.acceptSource(db, SYSTEM, {
      sourceId: source.id,
      reviewerUserId: reviewerId,
      note: "Browser-test fixture accepted for filter coverage only.",
    });
    for (const toStatus of ["pending_review", "verified", "published"] as const) {
      await repo.transitionOpportunityStatus(db, SYSTEM, {
        opportunityId: draft.id,
        toStatus,
        actorType: "user",
        actorUserId: reviewerId,
      });
    }
    created.push(fixture.slug);
  }

  console.log(JSON.stringify({ event: "e2e_fixtures_created", created }, null, 2));
}

main()
  .catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: "e2e_fixtures_failed",
        message: error instanceof Error ? error.message : String(error),
        cause:
          error && typeof error === "object" && "cause" in error
            ? String((error as { cause?: unknown }).cause)
            : null,
      }),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
