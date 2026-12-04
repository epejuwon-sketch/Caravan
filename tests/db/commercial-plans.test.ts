import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { listPlanCatalogue } from "@/modules/commercial/plans/service";
import { seedCommercialCatalogue } from "@/modules/commercial/plans/service";
import {
  activatePrice,
  approvePrice,
  createPriceDraft,
  rejectPrice,
  retirePrice,
  submitPriceForApproval,
} from "@/modules/commercial/pricing";
import { getDatabase, getSqlClient } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import { seedReferenceData } from "@/modules/database/seed/reference-data";

import { makeReviewerAccount } from "./review-helpers";
import {
  activatePlan,
  countRows,
  makeCommercialManager,
  planVersionId,
  priceIdFor,
  seedPlans,
  truncateCommercial,
} from "./commercial-helpers";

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

describe("commercial catalogue seeding", () => {
  it("seeds six plans and is idempotent", async () => {
    const counts = await seedCommercialCatalogue(getDatabase());
    expect(counts).toEqual({ plans: 0, versions: 0, entitlements: 0, prices: 0 });

    const catalogue = await listPlanCatalogue(getDatabase());
    expect(catalogue).toHaveLength(6);
    expect(catalogue[0]?.plan.slug).toBe("free");
    expect(catalogue.map((entry) => entry.plan.slug)).toEqual([
      "free",
      "starter",
      "pro",
      "business",
      "enterprise",
      "institutional",
    ]);
  });

  it("leaves paid plans and every price as proposals", async () => {
    const catalogue = await listPlanCatalogue(getDatabase());
    const paid = catalogue.filter((entry) => entry.plan.slug !== "free");
    for (const entry of paid) {
      expect(entry.plan.status).toBe("draft");
      expect(entry.prices.length).toBeGreaterThan(0);
      for (const price of entry.prices) {
        expect(price.status).toBe("draft");
        expect(price.approvedByUserId).toBeNull();
      }
    }
    const free = catalogue.find((entry) => entry.plan.slug === "free");
    expect(free?.plan.status).toBe("active");
    expect(free?.prices).toHaveLength(0);
  });

  it("counts applications as the only live limit on the free plan", async () => {
    const free = (await listPlanCatalogue(getDatabase())).find(
      (entry) => entry.plan.slug === "free",
    );
    const applications = free?.entitlements.find(
      (row) => row.featureKey === "applications.active",
    );
    expect(applications?.limitValue).toBe(1);
  });
});

describe("price approval lifecycle", () => {
  it("refuses activation before approval and approval by the submitter", async () => {
    const managerA = await makeCommercialManager("a@example.com");
    const managerB = await makeCommercialManager("b@example.com");
    const versionId = await planVersionId("starter");

    const draft = await createPriceDraft(getDatabase(), managerA.actor, {
      planVersionId: versionId,
      currencyCode: "NGN",
      interval: "monthly",
      amountMinor: 800_000,
      notes: "Test price",
    });
    expect(draft.status).toBe("draft");

    await expectCode(activatePrice(getDatabase(), managerA.actor, draft.id), "CONFLICT");

    await submitPriceForApproval(
      getDatabase(),
      managerA.actor,
      draft.id,
      "Ready for review",
    );
    await expectCode(
      approvePrice(getDatabase(), managerA.actor, draft.id, "Looks reasonable to me"),
      "FORBIDDEN",
    );

    const approved = await approvePrice(
      getDatabase(),
      managerB.actor,
      draft.id,
      "Checked against the pricing strategy",
    );
    expect(approved.status).toBe("approved");
    expect(approved.approvedByUserId).toBe(managerB.id);

    const active = await activatePrice(getDatabase(), managerB.actor, draft.id);
    expect(active.status).toBe("active");
    expect(active.effectiveFrom).not.toBeNull();
  });

  it("retires the previous price in the same slot instead of overwriting it", async () => {
    const managerA = await makeCommercialManager("a@example.com");
    const managerB = await makeCommercialManager("b@example.com");
    const versionId = await planVersionId("starter");

    async function createAndActivate(amount: number): Promise<string> {
      const draft = await createPriceDraft(getDatabase(), managerA.actor, {
        planVersionId: versionId,
        currencyCode: "NGN",
        interval: "monthly",
        amountMinor: amount,
        notes: "Slot test",
      });
      await submitPriceForApproval(
        getDatabase(),
        managerA.actor,
        draft.id,
        "Please review",
      );
      await approvePrice(
        getDatabase(),
        managerB.actor,
        draft.id,
        "Approved for the slot",
      );
      const active = await activatePrice(getDatabase(), managerB.actor, draft.id);
      return active.id;
    }

    const first = await createAndActivate(900_000);
    const second = await createAndActivate(950_000);

    const rows = await getSqlClient().unsafe<
      { id: string; status: string; amount: string }[]
    >(
      `select id, status, amount_minor::text as amount from plan_prices
       where currency_code = 'NGN' and interval = 'monthly'
         and market_code = 'NG' and amount_minor in (900000, 950000)
       order by amount_minor`,
    );
    const firstRow = rows.find((row) => row.id === first);
    const secondRow = rows.find((row) => row.id === second);
    expect(firstRow?.status).toBe("retired");
    expect(secondRow?.status).toBe("active");
  });

  it("rejects a price with a reason and records it", async () => {
    const managerA = await makeCommercialManager("a@example.com");
    const managerB = await makeCommercialManager("b@example.com");
    const versionId = await planVersionId("pro");

    const draft = await createPriceDraft(getDatabase(), managerA.actor, {
      planVersionId: versionId,
      currencyCode: "NGN",
      interval: "monthly",
      amountMinor: 1_600_000,
    });
    await submitPriceForApproval(getDatabase(), managerA.actor, draft.id);
    await expectCode(
      approvePrice(getDatabase(), managerB.actor, draft.id, "too short"),
      "BAD_REQUEST",
    );
    const rejected = await rejectPrice(
      getDatabase(),
      managerB.actor,
      draft.id,
      "The strategy says 1,500,000 for this tier.",
    );
    expect(rejected.status).toBe("draft");
    expect(rejected.submittedByUserId).toBeNull();
  });

  it("requires a reason to retire a live price", async () => {
    const managerA = await makeCommercialManager("a@example.com");
    const managerB = await makeCommercialManager("b@example.com");
    const versionId = await planVersionId("business");
    const draft = await createPriceDraft(getDatabase(), managerA.actor, {
      planVersionId: versionId,
      currencyCode: "NGN",
      interval: "monthly",
      amountMinor: 4_000_000,
    });
    await submitPriceForApproval(getDatabase(), managerA.actor, draft.id);
    await approvePrice(
      getDatabase(),
      managerB.actor,
      draft.id,
      "Approved for activation",
    );
    await activatePrice(getDatabase(), managerB.actor, draft.id);

    await expectCode(
      retirePrice(getDatabase(), managerB.actor, draft.id, "short"),
      "BAD_REQUEST",
    );
    const retired = await retirePrice(
      getDatabase(),
      managerB.actor,
      draft.id,
      "Replaced by an annual contract",
    );
    expect(retired.status).toBe("retired");
  });

  it("refuses commercial actions from a reviewer without the permission", async () => {
    const plain = await makeReviewerAccount("plain@example.com");
    await expectCode(
      createPriceDraft(getDatabase(), plain.actor, {
        planVersionId: await planVersionId("starter"),
        currencyCode: "NGN",
        interval: "monthly",
        amountMinor: 700_000,
      }),
      "FORBIDDEN",
    );
  });

  it("records an audit event for every approval step", async () => {
    const managerA = await makeCommercialManager("a@example.com");
    const managerB = await makeCommercialManager("b@example.com");
    const versionId = await planVersionId("starter");
    const draft = await createPriceDraft(getDatabase(), managerA.actor, {
      planVersionId: versionId,
      currencyCode: "NGN",
      interval: "monthly",
      amountMinor: 750_000,
    });
    await submitPriceForApproval(getDatabase(), managerA.actor, draft.id);
    await approvePrice(
      getDatabase(),
      managerB.actor,
      draft.id,
      "Approved after checking",
    );

    expect(await countRows("audit_events")).toBeGreaterThanOrEqual(3);
    const events = await getSqlClient().unsafe<{ event_type: string }[]>(
      `select event_type from audit_events where entity_id = $1 order by created_at`,
      [draft.id],
    );
    expect(events.map((row) => row.event_type)).toEqual([
      "commercial.price.created",
      "commercial.price.submitted",
      "commercial.price.approved",
    ]);
  });
});

describe("plan activation", () => {
  it("marks a proposed plan as available once an operator activates it", async () => {
    await activatePlan("starter");
    const starter = (await listPlanCatalogue(getDatabase())).find(
      (entry) => entry.plan.slug === "starter",
    );
    expect(starter?.plan.status).toBe("active");
    expect(starter?.version.status).toBe("active");
  });

  it("keeps a draft price out of the offered price lookup", async () => {
    await activatePlan("starter");
    const { findActivePrice } = await import("@/modules/commercial/plans/service");
    const offered = await findActivePrice(getDatabase(), {
      planSlug: "starter",
      interval: "monthly",
      currencyCode: "NGN",
      marketCode: "NG",
    });
    expect(offered).toBeNull();

    const priceId = await priceIdFor("starter");
    const managerA = await makeCommercialManager("a@example.com");
    const managerB = await makeCommercialManager("b@example.com");
    await submitPriceForApproval(
      getDatabase(),
      managerA.actor,
      priceId,
      "Seeded price review",
    );
    await approvePrice(getDatabase(), managerB.actor, priceId, "Approved for launch");
    await activatePrice(getDatabase(), managerB.actor, priceId);

    const nowOffered = await findActivePrice(getDatabase(), {
      planSlug: "starter",
      interval: "monthly",
      currencyCode: "NGN",
      marketCode: "NG",
    });
    expect(nowOffered?.price.id).toBe(priceId);
  });
});
