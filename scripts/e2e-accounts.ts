import "./load-env";

/**
 * Creates the accounts the browser journeys sign in with.
 *
 * Every address ends in `@caravan.test`, which is not a deliverable domain, and
 * every name is prefixed "E2E". Nothing here is a customer. The script refuses
 * to run without E2E_FIXTURES_ALLOWED=1 and refuses outright when
 * NODE_ENV=production, so it cannot seed a live database by accident.
 */
import { eq, sql } from "drizzle-orm";

import { hashPassword } from "@/modules/auth/password";
import { systemContext } from "@/modules/auth/access";
import {
  closeDatabase,
  getDatabase,
  isDatabaseConfigured,
} from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import * as repo from "@/modules/database/repositories";
import type { Actor } from "@/modules/auth/actor";
import { authCredentials, users } from "@/modules/database/schema";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import { provisionReviewer } from "@/modules/review/authorisation";

const SYSTEM = systemContext("admin_console");

const PASSWORD = process.env.E2E_PASSWORD ?? "Caravan-e2e-passphrase-1";

const APPLICANT = {
  email: "e2e-applicant@caravan.test",
  displayName: "E2E Applicant",
};

const OUTSIDER = {
  email: "e2e-outsider@caravan.test",
  displayName: "E2E Outsider",
};

const REVIEWER = {
  email: "e2e-reviewer@caravan.test",
  displayName: "E2E Reviewer",
};

const ORGANISATION = {
  legalName: "E2E Tenant Organisation Ltd",
};

async function ensureAccount(input: {
  email: string;
  displayName: string;
}): Promise<string> {
  const db = getDatabase();
  const [user] = await db
    .insert(users)
    .values({
      email: input.email,
      emailNormalized: input.email,
      displayName: input.displayName,
      emailVerifiedAt: new Date(),
    })
    .onConflictDoNothing()
    .returning({ id: users.id });

  let userId = user?.id;
  if (!userId) {
    const rows = await db.execute<{ id: string }>(
      sql`select id from users where email_normalized = ${input.email}`,
    );
    userId = rows[0]!.id;
  }

  const passwordHash = await hashPassword(PASSWORD);
  await db
    .insert(authCredentials)
    .values({ userId, passwordHash, passwordUpdatedAt: new Date() })
    .onConflictDoUpdate({
      target: authCredentials.userId,
      set: {
        passwordHash,
        passwordUpdatedAt: new Date(),
        failedAttempts: 0,
        lockedUntil: null,
      },
    });

  return userId;
}

function actorFor(userId: string, email: string, displayName: string): Actor {
  return {
    userId,
    email,
    displayName,
    status: "active",
    emailVerified: true,
    sessionId: "e2e-fixture-session",
    sessionExpiresAt: new Date(Date.now() + 3_600_000),
  };
}

async function ensureOrganisation(applicantId: string): Promise<string> {
  const db = getDatabase();
  const existing = await repo.listOrganisationsForUser(
    db,
    actorFor(applicantId, APPLICANT.email, APPLICANT.displayName),
    applicantId,
  );
  if (existing[0]) return existing[0].id;

  const created = await repo.createOrganisation(
    db,
    actorFor(applicantId, APPLICANT.email, APPLICANT.displayName),
    {
      legalName: ORGANISATION.legalName,
      displayName: ORGANISATION.legalName,
      organisationTypeSlug: "sme",
      countryCode: "NG",
    },
  );
  return created.id;
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to create browser-test accounts in production.");
  }
  if (process.env.E2E_FIXTURES_ALLOWED !== "1") {
    throw new Error("Set E2E_FIXTURES_ALLOWED=1 to confirm this database is scratch.");
  }
  if (!isDatabaseConfigured()) throw new Error("DATABASE_URL is not configured.");

  const db = getDatabase();
  await runMigrations(db);
  await seedReferenceData(db);

  const applicantId = await ensureAccount(APPLICANT);
  await ensureAccount(OUTSIDER);
  const reviewerId = await ensureAccount(REVIEWER);
  const organisationId = await ensureOrganisation(applicantId);

  // The reviewer reads the queue and verifies, but deliberately cannot publish:
  // the second-person rule needs a different account for that.
  const operatorId = await ensureAccount({
    email: "e2e-operator@caravan.test",
    displayName: "E2E Operator",
  });
  await provisionReviewer(db, {
    userId: reviewerId,
    operatorUserId: operatorId,
    reason: "Browser journey fixture",
    permissions: ["review_queue.read", "review_opportunity.verify"],
  });

  process.stdout.write(
    `accounts ready: applicant=${applicantId} reviewer=${reviewerId} organisation=${organisationId}\n`,
  );
}

main()
  .catch((error: unknown) => {
    process.stderr.write(`${String(error)}\n`);
    process.exitCode = 1;
  })
  .finally(() => closeDatabase());
