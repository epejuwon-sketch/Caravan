import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { getDatabase } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import {
  getAdminOverview,
  getDataGovernanceFacts,
  hasAdminPermission,
  listOrganisationsForSupport,
} from "@/modules/admin/overview";
import { createOrganisationForActor } from "@/modules/organisations/service";

import { makeReviewerAccount } from "./review-helpers";
import { actorFor, makeUser, truncateRegistry } from "./registry-helpers";

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
    return;
  }
  throw new Error(`Expected ${code}, but the call succeeded.`);
}

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
});

describe("admin overview", () => {
  it("refuses an account without an operator grant", async () => {
    const plain = actorFor(await makeUser("plain@example.com"));
    await expectCode(getAdminOverview(getDatabase(), plain), "FORBIDDEN");
  });

  it("refuses a grant that covers no administrative area", async () => {
    const { actor } = await makeReviewerAccount("empty@example.com", []);
    await expectCode(getAdminOverview(getDatabase(), actor), "FORBIDDEN");
  });

  it("counts stored rows rather than estimating", async () => {
    const { actor } = await makeReviewerAccount("operator@example.com", [
      "platform.operate",
    ]);
    const ownerId = await makeUser("org-owner@example.com");
    await createOrganisationForActor(getDatabase(), actorFor(ownerId), {
      legalName: "Counted Ltd",
      organisationTypeSlug: "startup",
      countryCode: "NG",
    });

    const overview = await getAdminOverview(getDatabase(), actor);
    expect(overview.counts.users).toBe(3);
    expect(overview.counts.organisations).toBe(1);
    expect(overview.counts.publishedOpportunities).toBe(0);
    expect(overview.counts.readinessClaimsPending).toBe(0);
    expect(overview.permissions).toEqual(["platform.operate"]);
  });

  it("exposes the permission helper", () => {
    expect(hasAdminPermission(["audit.read"], "audit.read")).toBe(true);
    expect(hasAdminPermission(["audit.read"], "platform.operate")).toBe(false);
  });
});

describe("organisation support view", () => {
  it("requires platform.operate", async () => {
    const { actor } = await makeReviewerAccount("no-support@example.com", [
      "application.review",
    ]);
    await expectCode(listOrganisationsForSupport(getDatabase(), actor), "FORBIDDEN");
  });

  it("returns membership counts without member personal data", async () => {
    const { actor } = await makeReviewerAccount("support@example.com", [
      "platform.operate",
    ]);
    const ownerId = await makeUser("support-owner@example.com");
    const organisation = await createOrganisationForActor(
      getDatabase(),
      actorFor(ownerId),
      {
        legalName: "Support Target Ltd",
        organisationTypeSlug: "startup",
        countryCode: "NG",
      },
    );

    const rows = await listOrganisationsForSupport(getDatabase(), actor);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(organisation.id);
    expect(rows[0]?.activeMembers).toBe(1);
    expect(Object.keys(rows[0] ?? {}).sort()).toEqual(
      [
        "activeMembers",
        "countryCode",
        "createdAt",
        "displayName",
        "id",
        "legalName",
        "status",
        "typeName",
      ].sort(),
    );
  });
});

describe("data governance facts", () => {
  it("requires data.governance", async () => {
    const { actor } = await makeReviewerAccount("no-governance@example.com", [
      "audit.read",
    ]);
    await expectCode(getDataGovernanceFacts(getDatabase(), actor), "FORBIDDEN");
  });

  it("reports zero documents while uploads are disabled", async () => {
    const { actor } = await makeReviewerAccount("governance@example.com", [
      "data.governance",
    ]);
    const facts = await getDataGovernanceFacts(getDatabase(), actor);
    expect(facts.counts.documents).toBe(0);
    expect(facts.counts.users).toBeGreaterThan(0);
    expect(facts.counts.auditEvents).toBeGreaterThanOrEqual(0);
  });
});
