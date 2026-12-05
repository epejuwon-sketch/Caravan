import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { getDatabase, getSqlClient } from "@/modules/database/client";
import { postgresErrorCode } from "@/modules/database/errors";
import { runMigrations } from "@/modules/database/migrations";
import * as repo from "@/modules/database/repositories";
import {
  applicationStatusHistory,
  applications,
  countries,
  opportunityCategories,
  opportunityCountries,
  opportunityStatusHistory,
  opportunities,
} from "@/modules/database/schema";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import { systemContext } from "@/modules/auth/access";
import type { Actor } from "@/modules/auth/actor";

/** Fixture writes and reads run as the internal console, never as a user. */
const SYSTEM = systemContext("admin_console");

function actorFor(userId: string): Actor {
  return {
    userId,
    email: "actor@example.com",
    displayName: null,
    status: "active",
    emailVerified: true,
    sessionId: "00000000-0000-0000-0000-000000000000",
    sessionExpiresAt: new Date(Date.now() + 60_000),
  };
}

async function captureError(operation: Promise<unknown>): Promise<unknown> {
  try {
    await operation;
    return null;
  } catch (error) {
    return error;
  }
}

async function makeUser(email: string): Promise<string> {
  const [local] = email.split("@");
  const user = await repo.createUser(getDatabase(), SYSTEM, {
    email,
    displayName: local ?? email,
  });
  await getSqlClient().unsafe(
    `update users set email_verified_at = now() where id = $1`,
    [user.id],
  );
  return user.id;
}

async function makeProvider(): Promise<string> {
  const provider = await repo.createProvider(getDatabase(), SYSTEM, {
    slug: "test-funder",
    officialName: "Test Funder",
    providerTypeSlug: "foundation",
    officialWebsiteUrl: "https://funder.example.com",
    countryCode: "NG",
  });
  return provider.id;
}

async function makeOrganisation(legalName = "Acme Ventures Ltd"): Promise<string> {
  const organisation = await repo.createOrganisation(getDatabase(), SYSTEM, {
    legalName,
    organisationTypeSlug: "startup",
    countryCode: "NG",
    sectorSlug: "technology",
    sizeCategory: "small",
  });
  return organisation.id;
}

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await getSqlClient().unsafe(`truncate table
    audit_events,
    opportunity_source_checks,
    opportunity_sources,
    opportunity_status_history,
    eligibility_criteria,
    application_status_history,
    applications,
    documents,
    opportunity_categories,
    opportunity_countries,
    opportunities,
    funding_providers,
    organisation_memberships,
    organisations,
    applicant_profile_categories,
    applicant_profiles,
    users,
    cities
    cascade`);
});

describe("users repository", () => {
  it("normalises email and finds a user case-insensitively", async () => {
    const created = await repo.createUser(getDatabase(), SYSTEM, {
      email: "  Ada@Example.COM ",
    });
    expect(created.email).toBe("Ada@Example.COM");
    expect(created.emailNormalized).toBe("ada@example.com");

    const found = await repo.findUserByEmail(getDatabase(), SYSTEM, "ADA@example.com");
    expect(found?.id).toBe(created.id);
  });

  it("anonymises a user without deleting the row", async () => {
    const created = await repo.createUser(getDatabase(), SYSTEM, {
      email: "ada@example.com",
      displayName: "Ada",
    });
    const anonymised = await repo.anonymiseUser(getDatabase(), SYSTEM, created.id);

    expect(anonymised.id).toBe(created.id);
    expect(anonymised.status).toBe("deleted");
    expect(anonymised.displayName).toBeNull();
    expect(anonymised.emailNormalized).toBe(`deleted+${created.id}@invalid.example`);
    expect(anonymised.deletedAt).toBeInstanceOf(Date);
  });
});

describe("applicant profiles repository", () => {
  it("upserts one profile per user and replaces interests atomically", async () => {
    const userId = await makeUser("ada@example.com");
    const profile = await repo.upsertApplicantProfile(getDatabase(), SYSTEM, {
      userId,
      applicantTypeSlug: "individuals",
      countryCode: "NG",
      headline: "Researcher",
    });
    const updated = await repo.upsertApplicantProfile(getDatabase(), SYSTEM, {
      userId,
      applicantTypeSlug: "startups",
      headline: "Founder",
      completionStatus: "in_progress",
    });

    expect(updated.id).toBe(profile.id);
    expect(updated.applicantTypeSlug).toBe("startups");
    expect(updated.completionStatus).toBe("in_progress");

    await repo.replaceProfileCategories(getDatabase(), SYSTEM, profile.id, [
      "grants",
      "fellowships",
      "grants",
    ]);
    expect(await repo.listProfileCategories(getDatabase(), SYSTEM, profile.id)).toEqual([
      "fellowships",
      "grants",
    ]);

    await repo.replaceProfileCategories(getDatabase(), SYSTEM, profile.id, [
      "competitions",
    ]);
    expect(await repo.listProfileCategories(getDatabase(), SYSTEM, profile.id)).toEqual([
      "competitions",
    ]);
  });
});

describe("organisations and memberships repository", () => {
  it("lists only organisations where the user has an active membership", async () => {
    const userId = await makeUser("owner@example.com");
    const organisationId = await makeOrganisation();

    const membership = await repo.addMembership(getDatabase(), SYSTEM, {
      organisationId,
      userId,
      role: "owner",
    });
    expect(membership.status).toBe("active");
    expect(membership.joinedAt).toBeInstanceOf(Date);

    const list = await repo.listOrganisationsForUser(getDatabase(), SYSTEM, userId);
    expect(list.map((row) => row.id)).toEqual([organisationId]);

    const active = await repo.findActiveMembership(
      getDatabase(),
      SYSTEM,
      organisationId,
      userId,
    );
    expect(active?.id).toBe(membership.id);

    await repo.revokeMembership(getDatabase(), SYSTEM, membership.id);
    expect(await repo.listOrganisationsForUser(getDatabase(), SYSTEM, userId)).toEqual(
      [],
    );
  });

  it("archives an organisation and stamps archived_at", async () => {
    const organisationId = await makeOrganisation("Archive Me Ltd");
    const archived = await repo.archiveOrganisation(
      getDatabase(),
      SYSTEM,
      organisationId,
    );
    expect(archived.status).toBe("archived");
    expect(archived.archivedAt).toBeInstanceOf(Date);
  });
});

describe("providers repository", () => {
  it("stores a provider and exposes the seeded categories in order", async () => {
    const provider = await repo.createProvider(getDatabase(), SYSTEM, {
      slug: "lagos-funder",
      officialName: "Lagos Funder",
      providerTypeSlug: "government-agency",
      officialWebsiteUrl: "https://lagos.example.gov.ng",
      countryCode: "NG",
    });

    expect(
      (await repo.findProviderBySlug(getDatabase(), SYSTEM, "lagos-funder"))?.id,
    ).toBe(provider.id);

    const categories = await repo.listActiveFundingCategories(getDatabase());
    expect(categories).toHaveLength(14);
    expect(categories[0]?.slug).toBe("grants");
  });
});

describe("opportunity repository", () => {
  it("creates a draft with categories and country coverage", async () => {
    const providerId = await makeProvider();
    const opportunity = await repo.createOpportunity(getDatabase(), SYSTEM, {
      slug: "lagos-sme-grant",
      title: "Lagos SME grant",
      summary: "Support for small businesses in Lagos.",
      description: "Full description of the Lagos SME grant programme.",
      providerId,
      opportunityType: "grant",
      closesAt: new Date("2027-01-31T23:59:59Z"),
      fundingMinMinor: 500_000_00,
      fundingMaxMinor: 2_000_000_00,
      currencyCode: "NGN",
      geographicScope: "subnational",
      categorySlugs: ["grants", "sme-funding"],
      countryCodes: ["NG"],
    });

    expect(opportunity.status).toBe("draft");

    const categories = await getDatabase()
      .select()
      .from(opportunityCategories)
      .where(eq(opportunityCategories.opportunityId, opportunity.id));
    expect(categories).toHaveLength(2);

    const coverage = await getDatabase()
      .select()
      .from(opportunityCountries)
      .where(eq(opportunityCountries.opportunityId, opportunity.id));
    expect(coverage.map((row) => row.countryCode)).toEqual(["NG"]);

    expect((await repo.searchPublishedOpportunities(getDatabase())).items).toEqual([]);
  });

  it("publishes through review with accepted evidence and lists publicly", async () => {
    const providerId = await makeProvider();
    const reviewerId = await makeUser("reviewer@example.com");
    const opportunity = await repo.createOpportunity(getDatabase(), SYSTEM, {
      slug: "verified-grant",
      title: "Verified grant",
      summary: "A grant with a verified source.",
      description: "Description of the verified grant.",
      providerId,
      opportunityType: "grant",
      closesAt: new Date("2099-01-31T23:59:59Z"),
      categorySlugs: ["grants"],
      countryCodes: ["NG"],
    });

    const source = await repo.addSource(getDatabase(), SYSTEM, {
      opportunityId: opportunity.id,
      sourceUrl: "https://funder.example.com/verified-grant",
      sourceTitle: "Official grant page",
      sourceType: "provider_page",
    });

    const reviewMove = await captureError(
      repo.transitionOpportunityStatus(getDatabase(), SYSTEM, {
        opportunityId: opportunity.id,
        toStatus: "pending_review",
        actorType: "user",
        actorUserId: reviewerId,
      }),
    );
    expect(reviewMove).toBeNull();

    await repo.acceptSource(getDatabase(), SYSTEM, {
      sourceId: source.id,
      reviewerUserId: reviewerId,
      note: "Checked the official page.",
    });

    await repo.transitionOpportunityStatus(getDatabase(), SYSTEM, {
      opportunityId: opportunity.id,
      toStatus: "verified",
      actorType: "user",
      actorUserId: reviewerId,
      evidenceId: source.id,
    });
    const published = await repo.transitionOpportunityStatus(getDatabase(), SYSTEM, {
      opportunityId: opportunity.id,
      toStatus: "published",
      actorType: "user",
      actorUserId: reviewerId,
    });
    expect(published.status).toBe("published");
    expect(published.publishedAt).toBeInstanceOf(Date);

    const listed = await repo.searchPublishedOpportunities(getDatabase(), {
      categorySlug: "grants",
      countryCode: "NG",
    });
    expect(listed.total).toBe(1);
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]?.slug).toBe("verified-grant");
    expect(listed.items[0]?.providerName).toBe("Test Funder");

    const history = await getDatabase()
      .select()
      .from(opportunityStatusHistory)
      .where(eq(opportunityStatusHistory.opportunityId, opportunity.id));
    expect(history).toHaveLength(3);
  });

  it("rejects a structurally invalid transition", async () => {
    const providerId = await makeProvider();
    const opportunity = await repo.createOpportunity(getDatabase(), SYSTEM, {
      slug: "skip-review",
      title: "Skip review",
      summary: "Summary text.",
      description: "Description text.",
      providerId,
      opportunityType: "grant",
    });

    const error = await captureError(
      repo.transitionOpportunityStatus(getDatabase(), SYSTEM, {
        opportunityId: opportunity.id,
        toStatus: "published",
        actorType: "user",
        actorUserId: await makeUser("reviewer2@example.com"),
      }),
    );
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe("CONFLICT");
  });

  it("refuses to publish without accepted evidence at the database level", async () => {
    const providerId = await makeProvider();
    const reviewerId = await makeUser("reviewer3@example.com");
    const opportunity = await repo.createOpportunity(getDatabase(), SYSTEM, {
      slug: "no-evidence",
      title: "No evidence",
      summary: "Summary text.",
      description: "Description text.",
      providerId,
      opportunityType: "grant",
    });

    await repo.transitionOpportunityStatus(getDatabase(), SYSTEM, {
      opportunityId: opportunity.id,
      toStatus: "pending_review",
      actorType: "system",
    });
    await repo.transitionOpportunityStatus(getDatabase(), SYSTEM, {
      opportunityId: opportunity.id,
      toStatus: "verified",
      actorType: "user",
      actorUserId: reviewerId,
    });

    const error = await captureError(
      repo.transitionOpportunityStatus(getDatabase(), SYSTEM, {
        opportunityId: opportunity.id,
        toStatus: "published",
        actorType: "user",
        actorUserId: reviewerId,
      }),
    );
    expect(postgresErrorCode(error)).toBe("23514");
  });

  it("expires published opportunities after the closing date", async () => {
    const providerId = await makeProvider();
    const reviewerId = await makeUser("reviewer4@example.com");
    const opportunity = await repo.createOpportunity(getDatabase(), SYSTEM, {
      slug: "closing-grant",
      title: "Closing grant",
      summary: "Summary text.",
      description: "Description text.",
      providerId,
      opportunityType: "grant",
      closesAt: new Date("2026-01-01T00:00:00Z"),
    });
    const source = await repo.addSource(getDatabase(), SYSTEM, {
      opportunityId: opportunity.id,
      sourceUrl: "https://funder.example.com/closing-grant",
      sourceTitle: "Official page",
      sourceType: "provider_page",
    });
    await repo.acceptSource(getDatabase(), SYSTEM, {
      sourceId: source.id,
      reviewerUserId: reviewerId,
    });

    for (const toStatus of ["pending_review", "verified", "published"] as const) {
      await repo.transitionOpportunityStatus(getDatabase(), SYSTEM, {
        opportunityId: opportunity.id,
        toStatus,
        actorType: "user",
        actorUserId: reviewerId,
      });
    }

    const expired = await repo.expireDueOpportunities(
      getDatabase(),
      systemContext("background_job"),
      new Date("2026-06-01T00:00:00Z"),
    );
    expect(expired).toBe(1);

    const [row] = await getDatabase()
      .select({ status: opportunities.status })
      .from(opportunities)
      .where(eq(opportunities.id, opportunity.id));
    expect(row?.status).toBe("expired");
    expect((await repo.searchPublishedOpportunities(getDatabase())).items).toEqual([]);
  });

  it("rejects an inverted funding range through the repository", async () => {
    const providerId = await makeProvider();
    const error = await captureError(
      repo.createOpportunity(getDatabase(), SYSTEM, {
        slug: "bad-funding",
        title: "Bad funding",
        summary: "Summary text.",
        description: "Description text.",
        providerId,
        opportunityType: "grant",
        fundingMinMinor: 900,
        fundingMaxMinor: 100,
        currencyCode: "NGN",
      }),
    );
    expect(postgresErrorCode(error)).toBe("23514");
  });
});

describe("evidence repository", () => {
  it("downgrades a source that became unreachable", async () => {
    const providerId = await makeProvider();
    const opportunity = await repo.createOpportunity(getDatabase(), SYSTEM, {
      slug: "evidence-check",
      title: "Evidence check",
      summary: "Summary text.",
      description: "Description text.",
      providerId,
      opportunityType: "grant",
    });
    const source = await repo.addSource(getDatabase(), SYSTEM, {
      opportunityId: opportunity.id,
      sourceUrl: "https://funder.example.com/check",
      sourceTitle: "Official page",
      sourceType: "provider_page",
    });

    const check = await repo.recordSourceCheck(getDatabase(), SYSTEM, {
      sourceId: source.id,
      outcome: "unreachable",
      httpStatus: 503,
    });
    expect(check.outcome).toBe("unreachable");

    const [row] = await repo.listSources(getDatabase(), SYSTEM, opportunity.id);
    expect(row?.status).toBe("unreachable");
    expect(await repo.listSourceChecks(getDatabase(), SYSTEM, source.id)).toHaveLength(1);
  });
});

describe("eligibility repository", () => {
  it("replaces the criterion set and keeps sort order", async () => {
    const providerId = await makeProvider();
    const opportunity = await repo.createOpportunity(getDatabase(), SYSTEM, {
      slug: "eligibility-grant",
      title: "Eligibility grant",
      summary: "Summary text.",
      description: "Description text.",
      providerId,
      opportunityType: "grant",
    });

    await repo.replaceCriteria(getDatabase(), SYSTEM, opportunity.id, [
      {
        criterionType: "applicant_type",
        requirement: "required",
        applicantTypeSlug: "startups",
      },
      { criterionType: "country", requirement: "required", countryCode: "NG" },
      {
        criterionType: "custom",
        requirement: "preferred",
        label: "Trading for 12 months",
      },
    ]);

    const criteria = await repo.listCriteria(getDatabase(), SYSTEM, opportunity.id);
    expect(criteria).toHaveLength(3);
    expect(criteria.map((row) => row.criterionType)).toEqual([
      "applicant_type",
      "country",
      "custom",
    ]);

    await repo.replaceCriteria(getDatabase(), SYSTEM, opportunity.id, [
      { criterionType: "country", requirement: "required", countryCode: "NG" },
    ]);
    expect(await repo.listCriteria(getDatabase(), SYSTEM, opportunity.id)).toHaveLength(
      1,
    );
  });
});

describe("documents repository", () => {
  it("never exposes storage keys and hides soft-deleted documents", async () => {
    const userId = await makeUser("docs@example.com");
    const document = await repo.createDocumentMetadata(getDatabase(), SYSTEM, {
      ownerUserId: userId,
      categorySlug: "proposal",
      displayName: "Business plan",
      storageProvider: "local",
      storageKey: "private/plan.pdf",
      sizeBytes: 1024,
      mimeType: "application/pdf",
    });

    const [listed] = await repo.listDocumentMetadataForUser(
      getDatabase(),
      SYSTEM,
      userId,
    );
    expect(listed?.id).toBe(document.id);
    expect(Object.keys(listed ?? {})).not.toContain("storageKey");

    await repo.softDeleteDocument(getDatabase(), SYSTEM, document.id);
    expect(await repo.listDocumentMetadataForUser(getDatabase(), SYSTEM, userId)).toEqual(
      [],
    );
  });

  it("rejects a document with two owners", async () => {
    const userId = await makeUser("docs2@example.com");
    const organisationId = await makeOrganisation("Doc Org Ltd");

    const error = await captureError(
      repo.createDocumentMetadata(getDatabase(), SYSTEM, {
        ownerUserId: userId,
        ownerOrganisationId: organisationId,
        categorySlug: "proposal",
        displayName: "Business plan",
      }),
    );
    expect(postgresErrorCode(error)).toBe("23514");
  });
});

describe("applications repository", () => {
  it("records the application workflow in history", async () => {
    const userId = await makeUser("applicant@example.com");
    const providerId = await makeProvider();
    const opportunity = await repo.createOpportunity(getDatabase(), SYSTEM, {
      slug: "apply-here",
      title: "Apply here",
      summary: "Summary text.",
      description: "Description text.",
      providerId,
      opportunityType: "grant",
    });

    const application = await repo.createApplication(getDatabase(), SYSTEM, {
      opportunityId: opportunity.id,
      ownerUserId: userId,
    });
    expect(application.status).toBe("draft");

    const submitted = await repo.transitionApplicationStatus(
      getDatabase(),
      actorFor(userId),
      {
        applicationId: application.id,
        toStatus: "submitted",
        actorType: "user",
        actorUserId: userId,
      },
    );
    expect(submitted.status).toBe("submitted");
    expect(submitted.submittedAt).toBeInstanceOf(Date);

    const history = await getDatabase()
      .select()
      .from(applicationStatusHistory)
      .where(eq(applicationStatusHistory.applicationId, application.id));
    expect(history).toHaveLength(2);
  });

  it("allows only one application per owner and opportunity", async () => {
    const userId = await makeUser("applicant2@example.com");
    const providerId = await makeProvider();
    const opportunity = await repo.createOpportunity(getDatabase(), SYSTEM, {
      slug: "one-application",
      title: "One application",
      summary: "Summary text.",
      description: "Description text.",
      providerId,
      opportunityType: "grant",
    });

    await repo.createApplication(getDatabase(), SYSTEM, {
      opportunityId: opportunity.id,
      ownerUserId: userId,
    });
    const error = await captureError(
      repo.createApplication(getDatabase(), SYSTEM, {
        opportunityId: opportunity.id,
        ownerUserId: userId,
      }),
    );
    expect(postgresErrorCode(error)).toBe("23505");
  });

  it("requires an owner on every application", async () => {
    const providerId = await makeProvider();
    const opportunity = await repo.createOpportunity(getDatabase(), SYSTEM, {
      slug: "no-owner",
      title: "No owner",
      summary: "Summary text.",
      description: "Description text.",
      providerId,
      opportunityType: "grant",
    });

    const error = await captureError(
      repo.createApplication(getDatabase(), SYSTEM, { opportunityId: opportunity.id }),
    );
    expect(postgresErrorCode(error)).toBe("23514");
  });
});

describe("audit repository", () => {
  it("records and lists audit events for an entity", async () => {
    const userId = await makeUser("audit@example.com");
    await repo.recordAuditEvent(getDatabase(), {
      eventType: "user.created",
      entityType: "user",
      entityId: userId,
      actorType: "user",
      actorUserId: userId,
      metadata: { source: "test" },
    });

    const events = await repo.listAuditEventsForEntity(
      getDatabase(),
      SYSTEM,
      "user",
      userId,
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.eventType).toBe("user.created");
  });

  it("rejects credentials in audit metadata", async () => {
    const error = await captureError(
      repo.recordAuditEvent(getDatabase(), {
        eventType: "user.login",
        entityType: "user",
        entityRef: "someone",
        metadata: { password: "hunter2" },
      }),
    );
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe("BAD_REQUEST");
  });

  it("requires an entity reference", async () => {
    const error = await captureError(
      repo.recordAuditEvent(getDatabase(), {
        eventType: "system.tick",
        entityType: "system",
      }),
    );
    expect(error).toBeInstanceOf(AppError);
  });
});

describe("reference geography", () => {
  it("lists countries and Nigerian regions from the seed", async () => {
    const countryRows = await repo.listCountries(getDatabase());
    expect(countryRows.map((row) => row.code).sort()).toEqual([
      "AE",
      "AU",
      "BE",
      "BR",
      "CA",
      "CL",
      "GB",
      "IN",
      "JP",
      "KR",
      "MX",
      "NG",
      "NZ",
      "SA",
      "SG",
      "US",
    ]);

    const regions = await repo.listRegions(getDatabase(), "NG");
    expect(regions).toHaveLength(37);
    expect(regions.some((row) => row.name === "Lagos")).toBe(true);

    const cities = await repo.listCities(getDatabase(), { countryCode: "NG" });
    expect(cities).toEqual([]);
  });

  it("accepts a reviewed city record and rejects a duplicate name", async () => {
    const city = await repo.createCity(getDatabase(), SYSTEM, {
      countryCode: "NG",
      name: "Ikeja",
    });
    expect(city.countryCode).toBe("NG");

    const duplicate = await captureError(
      repo.createCity(getDatabase(), SYSTEM, { countryCode: "NG", name: "ikeja" }),
    );
    expect(postgresErrorCode(duplicate)).toBe("23505");
  });
});

describe("table isolation", () => {
  it("keeps applications scoped to their owner", async () => {
    const providerId = await makeProvider();
    const opportunity = await repo.createOpportunity(getDatabase(), SYSTEM, {
      slug: "scoped",
      title: "Scoped",
      summary: "Summary text.",
      description: "Description text.",
      providerId,
      opportunityType: "grant",
    });
    const alice = await makeUser("alice@example.com");
    const bob = await makeUser("bob@example.com");

    await repo.createApplication(getDatabase(), SYSTEM, {
      opportunityId: opportunity.id,
      ownerUserId: alice,
    });

    expect(await repo.listApplicationsForUser(getDatabase(), SYSTEM, alice)).toHaveLength(
      1,
    );
    expect(await repo.listApplicationsForUser(getDatabase(), SYSTEM, bob)).toHaveLength(
      0,
    );
    expect(await getDatabase().select().from(applications)).toHaveLength(1);
  });
});

describe("seed and countries", () => {
  it("keeps the default currency link intact", async () => {
    const [nigeria] = await getDatabase()
      .select()
      .from(countries)
      .where(eq(countries.code, "NG"));
    expect(nigeria?.defaultCurrencyCode).toBe("NGN");
  });
});
