import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { getDatabase, getSqlClient } from "@/modules/database/client";
import {
  applicantProfiles,
  applications,
  auditEvents,
  authSessions,
  eligibilityProfiles,
  organisationMemberships,
  organisations,
  users,
} from "@/modules/database/schema";
import { runMigrations } from "@/modules/database/migrations";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import { exportPersonalData, erasePersonalData } from "@/modules/privacy/service";
import type { Actor } from "@/modules/auth/actor";

import { makePublishedOpportunity, truncateRegistry } from "./registry-helpers";

function actorFor(userId: string, email: string): Actor {
  return {
    userId,
    email,
    displayName: null,
    status: "active",
    emailVerified: true,
    sessionId: "00000000-0000-0000-0000-000000000000",
    sessionExpiresAt: new Date(Date.now() + 60_000),
  };
}

async function makeAccount(email: string): Promise<string> {
  const [row] = await getDatabase()
    .insert(users)
    .values({ email, emailNormalized: email.toLowerCase(), displayName: "Test Person" })
    .returning({ id: users.id });
  if (!row) throw new Error("user insert failed");
  await getDatabase()
    .insert(authSessions)
    .values({
      userId: row.id,
      userAgent: "vitest",
      ipHash: "0".repeat(64),
      expiresAt: new Date(Date.now() + 60_000),
    });
  return row.id;
}

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
  await getSqlClient().unsafe(`truncate table users, organisations cascade`);
});

describe("personal data export", () => {
  it("returns the caller's own records and never another account's", async () => {
    const ada = await makeAccount("ada@example.com");
    const grace = await makeAccount("grace@example.com");

    await getDatabase()
      .insert(applicantProfiles)
      .values({
        userId: ada,
        applicantTypeSlug: "individuals",
        headline: "Founder building irrigation",
      });
    await getDatabase()
      .insert(applicantProfiles)
      .values({
        userId: grace,
        applicantTypeSlug: "individuals",
        headline: "Consultant",
      });
    await getDatabase().insert(eligibilityProfiles).values({
      ownerType: "individual",
      userId: grace,
      applicantTypeSlug: "individuals",
      countryCode: "NG",
    });

    const bundle = await exportPersonalData(
      getDatabase(),
      actorFor(ada, "ada@example.com"),
    );

    expect(bundle.account.email).toBe("ada@example.com");
    expect(JSON.stringify(bundle.profile)).toContain("irrigation");
    const serialised = JSON.stringify(bundle);
    expect(serialised).not.toContain("grace@example.com");
    expect(serialised).not.toContain("Consultant");
    expect(bundle.eligibilityProfiles).toHaveLength(0);
    expect(bundle.auditEvents.every((event) => event !== null)).toBe(true);
  });

  it("never exports a secret or a storage key", async () => {
    const ada = await makeAccount("ada@example.com");
    const bundle = await exportPersonalData(
      getDatabase(),
      actorFor(ada, "ada@example.com"),
    );

    const serialised = JSON.stringify(bundle).toLowerCase();
    for (const forbidden of [
      "passwordhash",
      "password_hash",
      "tokenhash",
      "storagekey",
    ]) {
      expect(serialised).not.toContain(forbidden);
    }
    expect(bundle.withheld.map((entry) => entry.category)).toEqual([
      "credentials",
      "other_people",
    ]);
  });
});

describe("personal data erasure", () => {
  it("erases profile, sessions and identifiers, and records the erasure", async () => {
    const ada = await makeAccount("ada@example.com");
    await getDatabase()
      .insert(applicantProfiles)
      .values({ userId: ada, applicantTypeSlug: "individuals", headline: "Founder" });

    const report = await erasePersonalData(
      getDatabase(),
      actorFor(ada, "ada@example.com"),
      "I no longer need the service.",
    );

    expect(report.erased.profiles).toBe(1);
    expect(report.erased.sessions).toBe(1);
    expect(report.erased.accountIdentifiers).toBe(1);

    const [account] = await getDatabase().select().from(users).where(eq(users.id, ada));
    expect(account?.status).toBe("deleted");
    expect(account?.email).toBe(`deleted-${ada}@caravan.invalid`);
    expect(account?.displayName).toBeNull();
    expect(account?.deletedAt).not.toBeNull();

    const profiles = await getDatabase()
      .select()
      .from(applicantProfiles)
      .where(eq(applicantProfiles.userId, ada));
    expect(profiles).toHaveLength(0);

    const events = await getDatabase()
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.entityId, ada));
    expect(events.map((event) => event.eventType)).toContain("privacy.erasure_completed");
  });

  it("refuses to erase an account that holds an application", async () => {
    const ada = await makeAccount("ada@example.com");
    const { opportunity } = await makePublishedOpportunity({
      slug: "erase-blocked-grant",
      title: "Grant with an application",
    });
    await getDatabase().insert(applications).values({
      opportunityId: opportunity.id,
      ownerUserId: ada,
      status: "draft",
    });

    await expect(
      erasePersonalData(
        getDatabase(),
        actorFor(ada, "ada@example.com"),
        "Please erase everything.",
      ),
    ).rejects.toThrow(/applications/i);

    const [account] = await getDatabase().select().from(users).where(eq(users.id, ada));
    expect(account?.status).toBe("active");
    expect(account?.email).toBe("ada@example.com");
  });

  it("refuses to erase an organisation owner, so a team is not orphaned", async () => {
    const ada = await makeAccount("ada@example.com");
    const [organisation] = await getDatabase()
      .insert(organisations)
      .values({
        legalName: "Ada Farms Ltd",
        displayName: "Ada Farms",
        organisationTypeSlug: "sme",
        countryCode: "NG",
      })
      .returning({ id: organisations.id });
    await getDatabase().insert(organisationMemberships).values({
      organisationId: organisation!.id,
      userId: ada,
      role: "owner",
    });

    await expect(
      erasePersonalData(
        getDatabase(),
        actorFor(ada, "ada@example.com"),
        "Please erase everything.",
      ),
    ).rejects.toThrow(/ownership/i);
  });
});
