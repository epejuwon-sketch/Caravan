import { and, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { getDatabase } from "@/modules/database/client";
import { postgresErrorCode } from "@/modules/database/errors";
import { runMigrations } from "@/modules/database/migrations";
import * as repo from "@/modules/database/repositories";
import {
  auditEvents,
  opportunityBeneficiaryTypes,
  opportunityCategories,
  opportunityCountries,
  opportunityRequiredDocuments,
} from "@/modules/database/schema";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import {
  archiveOpportunity,
  createOpportunityDraft,
  recordOpportunitySource,
  setOpportunityClassifications,
  setOpportunityEligibility,
  submitOpportunityForReview,
  updateOpportunityDraftRecord,
} from "@/modules/opportunities/service";

import {
  actorFor,
  captureError,
  makeDraft,
  makeProvider,
  makePublishedOpportunity,
  makeUser,
  SYSTEM,
  truncateRegistry,
} from "./registry-helpers";

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
});

async function auditEventTypes(entityId: string): Promise<string[]> {
  const rows = await getDatabase()
    .select({ eventType: auditEvents.eventType })
    .from(auditEvents)
    .where(
      and(eq(auditEvents.entityId, entityId), eq(auditEvents.entityType, "opportunity")),
    );
  return rows.map((row) => row.eventType);
}

describe("opportunity draft management", () => {
  it("creates a draft with classifications, documents and an audit trail", async () => {
    const provider = await makeProvider();
    const draft = await createOpportunityDraft(getDatabase(), SYSTEM, {
      slug: "lagos-sme-grant",
      title: "Lagos SME grant",
      summary: "Working capital support for Lagos SMEs.",
      description: "A grant for registered SMEs operating in Lagos State.",
      providerId: provider.id,
      opportunityType: "grant",
      closesAt: new Date("2027-03-31T23:00:00Z"),
      fundingMinMinor: 100_000_000,
      fundingMaxMinor: 500_000_000,
      currencyCode: "NGN",
      fundingStructure: "grant",
      categorySlugs: ["grants", "sme-funding"],
      countryCodes: ["NG"],
      beneficiaryTypeSlugs: ["startups", "small-businesses"],
      requiredDocumentSlugs: ["registration-certificate", "bank-statement"],
    });

    expect(draft.status).toBe("draft");
    expect(draft.publishedAt).toBeNull();
    expect(draft.fundingMinMinor).toBe(100_000_000);

    const [categories, countries, beneficiaries, documents] = await Promise.all([
      getDatabase()
        .select()
        .from(opportunityCategories)
        .where(eq(opportunityCategories.opportunityId, draft.id)),
      getDatabase()
        .select()
        .from(opportunityCountries)
        .where(eq(opportunityCountries.opportunityId, draft.id)),
      getDatabase()
        .select()
        .from(opportunityBeneficiaryTypes)
        .where(eq(opportunityBeneficiaryTypes.opportunityId, draft.id)),
      getDatabase()
        .select()
        .from(opportunityRequiredDocuments)
        .where(eq(opportunityRequiredDocuments.opportunityId, draft.id)),
    ]);

    expect(categories).toHaveLength(2);
    expect(countries).toHaveLength(1);
    expect(beneficiaries).toHaveLength(2);
    expect(documents).toHaveLength(2);

    expect(await auditEventTypes(draft.id)).toContain("opportunity.created");
  });

  it("rejects contradictory funding input with a field-level message", async () => {
    const provider = await makeProvider();

    const error = await captureError(
      createOpportunityDraft(getDatabase(), SYSTEM, {
        slug: "bad-money",
        title: "Bad money",
        summary: "Invalid funding structure.",
        description: "Invalid funding structure.",
        providerId: provider.id,
        opportunityType: "grant",
        fundingMinMinor: 100,
        fixedAwardMinor: 500,
        currencyCode: "NGN",
      }),
    );

    expect(error).toBeInstanceOf(AppError);
    const appError = error as AppError;
    expect(appError.code).toBe("BAD_REQUEST");
    expect(JSON.stringify(appError.details)).toContain("fixedAwardMinor");
  });

  it("rejects an unknown provider id", async () => {
    const error = await captureError(
      createOpportunityDraft(getDatabase(), SYSTEM, {
        slug: "orphan-grant",
        title: "Orphan grant",
        summary: "Points at a provider that does not exist.",
        description: "Points at a provider that does not exist.",
        providerId: "00000000-0000-4000-8000-000000000000",
        opportunityType: "grant",
      }),
    );

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe("NOT_FOUND");
  });

  it("updates a draft and records the change", async () => {
    const provider = await makeProvider();
    const draft = await makeDraft({ providerId: provider.id, slug: "editable" });

    const updated = await updateOpportunityDraftRecord(getDatabase(), SYSTEM, draft.id, {
      title: "Edited title",
      summary: "Edited summary.",
    });

    expect(updated.title).toBe("Edited title");
    expect(updated.summary).toBe("Edited summary.");
    expect(await auditEventTypes(draft.id)).toContain("opportunity.updated");
  });

  it("refuses to edit a published record", async () => {
    const { opportunity } = await makePublishedOpportunity({ slug: "locked-grant" });

    const error = await captureError(
      updateOpportunityDraftRecord(getDatabase(), SYSTEM, opportunity.id, {
        title: "Silent edit",
      }),
    );

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe("CONFLICT");
  });

  it("replaces classifications and then locks them after review starts", async () => {
    const provider = await makeProvider();
    const draft = await makeDraft({ providerId: provider.id, slug: "classified" });

    await setOpportunityClassifications(getDatabase(), SYSTEM, draft.id, {
      categorySlugs: ["fellowships"],
      countryCodes: ["GB"],
      beneficiaryTypeSlugs: ["ngos"],
      requiredDocumentSlugs: ["registration-certificate"],
    });

    const [categories] = await getDatabase()
      .select()
      .from(opportunityCategories)
      .where(eq(opportunityCategories.opportunityId, draft.id));
    expect(categories?.categorySlug).toBe("fellowships");

    await recordOpportunitySource(getDatabase(), SYSTEM, {
      opportunityId: draft.id,
      sourceUrl: "https://funder.example.com/classified",
      sourceTitle: "Programme page",
      sourceType: "provider_page",
      retrievedAt: new Date("2026-12-01T00:00:00Z"),
      lastCheckedAt: new Date("2026-12-02T00:00:00Z"),
    });
    await submitOpportunityForReview(getDatabase(), SYSTEM, draft.id);

    const error = await captureError(
      setOpportunityClassifications(getDatabase(), SYSTEM, draft.id, {
        categorySlugs: ["grants"],
      }),
    );
    expect((error as AppError).code).toBe("CONFLICT");
  });

  it("rejects a duplicate slug", async () => {
    const provider = await makeProvider();
    await makeDraft({ providerId: provider.id, slug: "taken" });

    const error = await captureError(
      makeDraft({ providerId: provider.id, slug: "taken" }),
    );
    expect(postgresErrorCode(error)).toBe("23505");
  });

  it("requires a source before submission and then moves to pending review", async () => {
    const provider = await makeProvider();
    const draft = await makeDraft({ providerId: provider.id, slug: "needs-source" });

    const error = await captureError(
      submitOpportunityForReview(getDatabase(), SYSTEM, draft.id),
    );
    expect((error as AppError).code).toBe("CONFLICT");

    await recordOpportunitySource(getDatabase(), SYSTEM, {
      opportunityId: draft.id,
      sourceUrl: "https://funder.example.com/needs-source",
      sourceTitle: "Programme page",
      sourceType: "provider_page",
      retrievedAt: new Date("2026-12-01T00:00:00Z"),
      lastCheckedAt: new Date("2026-12-02T00:00:00Z"),
    });

    const submitted = await submitOpportunityForReview(getDatabase(), SYSTEM, draft.id);
    expect(submitted.status).toBe("pending_review");
    expect(await auditEventTypes(draft.id)).toContain("opportunity.status_changed");
  });

  it("archives a record with a reason and a timestamp", async () => {
    const { opportunity } = await makePublishedOpportunity({ slug: "to-archive" });

    const archived = await archiveOpportunity(
      getDatabase(),
      SYSTEM,
      opportunity.id,
      "Programme withdrawn by the funder.",
    );

    expect(archived.status).toBe("archived");
    expect(archived.archivedAt).toBeInstanceOf(Date);
  });

  it("refuses registry writes from a user context", async () => {
    const provider = await makeProvider();
    const user = actorFor(await makeUser("plain@example.com"));

    const error = await captureError(
      createOpportunityDraft(getDatabase(), user, {
        slug: "not-allowed",
        title: "Not allowed",
        summary: "A user cannot create a record.",
        description: "A user cannot create a record.",
        providerId: provider.id,
        opportunityType: "grant",
      }),
    );

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe("NOT_FOUND");
  });
});

describe("eligibility criteria", () => {
  it("stores a criteria set and replaces it atomically", async () => {
    const provider = await makeProvider();
    const draft = await makeDraft({ providerId: provider.id, slug: "eligibility" });

    await setOpportunityEligibility(getDatabase(), SYSTEM, draft.id, {
      criteria: [
        {
          criterionType: "country",
          requirement: "required",
          countryCode: "NG",
          label: "Registered in Nigeria",
        },
        {
          criterionType: "organisation_age",
          requirement: "preferred",
          minOrganisationAgeMonths: 6,
        },
      ],
    });

    const first = await repo.listCriteria(getDatabase(), SYSTEM, draft.id);
    expect(first).toHaveLength(2);
    expect(first[0]?.sortOrder).toBe(0);

    await setOpportunityEligibility(getDatabase(), SYSTEM, draft.id, {
      criteria: [
        {
          criterionType: "custom",
          requirement: "unknown",
          label: "Contact the funder",
          details: "Ask the funder",
        },
      ],
    });

    const second = await repo.listCriteria(getDatabase(), SYSTEM, draft.id);
    expect(second).toHaveLength(1);
    expect(second[0]?.criterionType).toBe("custom");
  });

  it("rejects a malformed criterion", async () => {
    const provider = await makeProvider();
    const draft = await makeDraft({ providerId: provider.id, slug: "bad-criterion" });

    const error = await captureError(
      setOpportunityEligibility(getDatabase(), SYSTEM, draft.id, {
        criteria: [{ criterionType: "not-a-type", requirement: "required" }],
      }),
    );

    expect((error as AppError).code).toBe("BAD_REQUEST");
  });
});
