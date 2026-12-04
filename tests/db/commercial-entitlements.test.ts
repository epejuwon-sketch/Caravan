import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { resolveBillingSubject, resolveUsageSubject } from "@/modules/commercial/access";
import {
  getEntitlementSnapshot,
  requireEntitlement,
} from "@/modules/commercial/entitlements/service";
import { grantComplimentarySubscription } from "@/modules/commercial/subscriptions";
import { createApplication } from "@/modules/applications/service";
import { getDatabase } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import { seedReferenceData } from "@/modules/database/seed/reference-data";

import {
  addMember,
  makeCommercialManager,
  makeOrganisation,
  makeUserActor,
  seedPlans,
  truncateCommercial,
} from "./commercial-helpers";
import { makePublishedOpportunity } from "./registry-helpers";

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
  await truncateCommercial();
  await seedPlans();
});

describe("free allowance", () => {
  it("allows the first application and refuses the second", async () => {
    const owner = await makeUserActor("applicant@example.com");
    const first = await makePublishedOpportunity({
      slug: "grant-one",
      title: "Grant one",
      provider: { slug: "provider-one", officialName: "Provider One" },
    });
    const second = await makePublishedOpportunity({
      slug: "grant-two",
      title: "Grant two",
      provider: { slug: "provider-two", officialName: "Provider Two" },
      reviewerEmail: "reviewer-two@example.com",
    });

    await requireEntitlement(getDatabase(), owner.actor, "applications.active");
    await createApplication(getDatabase(), owner.actor, {
      opportunityId: first.opportunity.id,
    });

    await expectCode(
      requireEntitlement(getDatabase(), owner.actor, "applications.active"),
      "FORBIDDEN",
    );

    const snapshot = await getEntitlementSnapshot(getDatabase(), owner.actor);
    expect(snapshot.access).toBe("free");
    expect(snapshot.plan?.slug).toBe("free");
    const applications = snapshot.decisions.find(
      (decision) => decision.key === "applications.active",
    );
    expect(applications?.used).toBe(1);
    expect(applications?.limit).toBe(1);
    expect(applications?.upgradeRequired).toBe(true);
    expect(second.opportunity.id).toBeTruthy();
  });

  it("counts only live applications against the limit", async () => {
    const owner = await makeUserActor("applicant@example.com");
    const first = await makePublishedOpportunity({
      slug: "grant-a",
      title: "Grant A",
      provider: { slug: "provider-a", officialName: "Provider A" },
    });
    await createApplication(getDatabase(), owner.actor, {
      opportunityId: first.opportunity.id,
    });
    await expectCode(
      requireEntitlement(getDatabase(), owner.actor, "applications.active"),
      "FORBIDDEN",
    );
    await getDatabase().execute(
      // Simulate a withdrawn application: it no longer consumes a workspace.
      (await import("drizzle-orm")).sql`update applications set status = 'withdrawn'`,
    );
    await requireEntitlement(getDatabase(), owner.actor, "applications.active");
  });
});

describe("paid entitlements", () => {
  it("grants a complimentary plan and lifts the free limits", async () => {
    const manager = await makeCommercialManager();
    const owner = await makeUserActor("applicant@example.com");
    const opportunity = await makePublishedOpportunity({
      slug: "grant-complimentary",
      title: "Grant",
      provider: {
        slug: "provider-complimentary",
        officialName: "Provider Complimentary",
      },
    });
    await createApplication(getDatabase(), owner.actor, {
      opportunityId: opportunity.opportunity.id,
    });
    await expectCode(
      requireEntitlement(getDatabase(), owner.actor, "applications.active"),
      "FORBIDDEN",
    );

    const subscription = await grantComplimentarySubscription(
      getDatabase(),
      manager.actor,
      {
        planSlug: "pro",
        interval: "monthly",
        currencyCode: "NGN",
        reason: "Pilot participant in the Lagos cohort",
        targetUserId: owner.id,
      },
    );
    expect(subscription.status).toBe("active");
    expect(subscription.source).toBe("complimentary");

    const snapshot = await getEntitlementSnapshot(getDatabase(), owner.actor);
    expect(snapshot.access).toBe("paid");
    expect(snapshot.plan?.slug).toBe("pro");
    await requireEntitlement(getDatabase(), owner.actor, "applications.active");
    const funding = snapshot.decisions.find(
      (decision) => decision.key === "applications.funding_tracking",
    );
    expect(funding?.allowed).toBe(true);
  });

  it("requires a written reason for a complimentary grant", async () => {
    const manager = await makeCommercialManager();
    const owner = await makeUserActor("applicant@example.com");
    await expectCode(
      grantComplimentarySubscription(getDatabase(), manager.actor, {
        planSlug: "pro",
        interval: "monthly",
        currencyCode: "NGN",
        reason: "short",
        targetUserId: owner.id,
      }),
      "BAD_REQUEST",
    );
  });

  it("refuses a second live subscription", async () => {
    const manager = await makeCommercialManager();
    const owner = await makeUserActor("applicant@example.com");
    const input = {
      planSlug: "pro",
      interval: "monthly" as const,
      currencyCode: "NGN",
      reason: "Second grant attempt on the same account",
      targetUserId: owner.id,
    };
    await grantComplimentarySubscription(getDatabase(), manager.actor, input);
    await expectCode(
      grantComplimentarySubscription(getDatabase(), manager.actor, {
        ...input,
        reason: "A second grant must be refused cleanly",
      }),
      "CONFLICT",
    );
  });
});

describe("organisation limits and billing access", () => {
  it("counts seats against the plan and refuses over-limit invites", async () => {
    const manager = await makeCommercialManager();
    const owner = await makeUserActor("owner@example.com");
    const colleague = await makeUserActor("colleague@example.com");
    const organisationId = await makeOrganisation();
    await addMember(organisationId, owner.id, "owner");
    await addMember(organisationId, colleague.id, "member");

    await expectCode(
      requireEntitlement(getDatabase(), owner.actor, "organisation.seats", {
        organisationId,
        quantity: 1,
      }),
      "FORBIDDEN",
    );

    await grantComplimentarySubscription(getDatabase(), manager.actor, {
      planSlug: "business",
      interval: "monthly",
      currencyCode: "NGN",
      reason: "Pilot organisation for the Abuja cohort",
      organisationId,
    });

    const snapshot = await getEntitlementSnapshot(getDatabase(), owner.actor, {
      organisationId,
    });
    expect(snapshot.access).toBe("paid");
    expect(snapshot.plan?.slug).toBe("business");
    await requireEntitlement(getDatabase(), owner.actor, "organisation.seats", {
      organisationId,
      quantity: 3,
    });
  });

  it("lets any active member be counted but restricts billing reads", async () => {
    const owner = await makeUserActor("owner@example.com");
    const member = await makeUserActor("member@example.com");
    const organisationId = await makeOrganisation();
    await addMember(organisationId, owner.id, "owner");
    await addMember(organisationId, member.id, "member");

    const usageSubject = await resolveUsageSubject(getDatabase(), member.actor, {
      organisationId,
    });
    expect(usageSubject.organisationId).toBe(organisationId);

    await expectCode(
      resolveBillingSubject(getDatabase(), member.actor, { organisationId }),
      "FORBIDDEN",
    );
  });

  it("reports a foreign organisation as missing", async () => {
    const outsider = await makeUserActor("outsider@example.com");
    const organisationId = await makeOrganisation();
    await expectCode(
      resolveBillingSubject(getDatabase(), outsider.actor, { organisationId }),
      "NOT_FOUND",
    );
  });
});
