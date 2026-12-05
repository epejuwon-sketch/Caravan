import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { getDatabase, getSqlClient } from "@/modules/database/client";
import { postgresErrorCode } from "@/modules/database/errors";
import { runMigrations } from "@/modules/database/migrations";
import {
  administrativeRegions,
  applicantProfiles,
  auditEvents,
  countries,
  documents,
  eligibilityCriteria,
  fundingProviders,
  opportunitySources,
  opportunityStatusHistory,
  opportunities,
  organisationMemberships,
  organisations,
  users,
} from "@/modules/database/schema";
import { seedReferenceData } from "@/modules/database/seed/reference-data";

async function captureError(operation: Promise<unknown>): Promise<unknown> {
  try {
    await operation;
    return null;
  } catch (error) {
    return error;
  }
}

async function makeUser(email = "ada@example.com"): Promise<string> {
  const [row] = await getDatabase()
    .insert(users)
    .values({ email, emailNormalized: email.toLowerCase() })
    .returning({ id: users.id });
  if (!row) throw new Error("user insert failed");
  return row.id;
}

async function makeProvider(): Promise<string> {
  const [row] = await getDatabase()
    .insert(fundingProviders)
    .values({
      slug: "test-funder",
      officialName: "Test Funder",
      normalisedName: "testfunder",
      displayName: "Test Funder",
      providerTypeSlug: "foundation",
      officialWebsiteUrl: "https://example.com",
    })
    .returning({ id: fundingProviders.id });
  if (!row) throw new Error("provider insert failed");
  return row.id;
}

async function makeDraftOpportunity(
  providerId: string,
  slug = "test-grant",
): Promise<string> {
  const [row] = await getDatabase()
    .insert(opportunities)
    .values({
      slug,
      title: "Test grant",
      summary: "A test grant summary.",
      description: "A test grant description.",
      providerId,
      opportunityType: "grant",
    })
    .returning({ id: opportunities.id });
  if (!row) throw new Error("opportunity insert failed");
  return row.id;
}

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await getSqlClient().unsafe(`truncate table
    discovery_candidate_changes,
    discovery_run_errors,
    discovery_candidate_matches,
    discovery_candidates,
    discovery_runs,
    discovery_source_reviews,
    discovery_sources,
    audit_events,
    auth_tokens,
    auth_sessions,
    auth_credentials,
    opportunity_source_checks,
    opportunity_sources,
    opportunity_status_history,
    eligibility_criteria,
    application_response_versions,
    application_responses,
    application_questions,
    application_disbursements,
    application_awards,
    application_budget_items,
    application_funding_requests,
    application_notes,
    application_tasks,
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

describe("schema inventory", () => {
  it("creates every domain table", async () => {
    const rows = await getSqlClient()<{ table_name: string }[]>`
      select table_name from information_schema.tables
      where table_schema = 'public' order by table_name
    `;
    expect(rows.map((row) => row.table_name)).toEqual([
      "administrative_regions",
      "ai_invocations",
      "ai_suggestions",
      "applicant_actions",
      "applicant_profile_categories",
      "applicant_profiles",
      "applicant_types",
      "application_awards",
      "application_budget_items",
      "application_disbursements",
      "application_funding_requests",
      "application_notes",
      "application_questions",
      "application_response_versions",
      "application_responses",
      "application_status_history",
      "application_tasks",
      "applications",
      "audit_events",
      "auth_credentials",
      "auth_sessions",
      "auth_tokens",
      "business_stages",
      "cities",
      "claim_conflicts",
      "countries",
      "currencies",
      "discovery_candidate_changes",
      "discovery_candidate_matches",
      "discovery_candidates",
      "discovery_change_assessments",
      "discovery_run_errors",
      "discovery_runs",
      "discovery_source_reviews",
      "discovery_sources",
      "document_categories",
      "documents",
      "duplicate_resolutions",
      "eligibility_assessment_criteria",
      "eligibility_assessments",
      "eligibility_criteria",
      "eligibility_profile_field_states",
      "eligibility_profile_sectors",
      "eligibility_profile_versions",
      "eligibility_profiles",
      "email_deliveries",
      "evidence_decisions",
      "funding_categories",
      "funding_providers",
      "integration_records",
      "invoice_line_items",
      "invoices",
      "mfa_recovery_codes",
      "opportunities",
      "opportunity_beneficiary_types",
      "opportunity_categories",
      "opportunity_countries",
      "opportunity_evidence",
      "opportunity_funding_amounts",
      "opportunity_required_documents",
      "opportunity_source_checks",
      "opportunity_sources",
      "opportunity_status_history",
      "opportunity_verifications",
      "organisation_invitations",
      "organisation_memberships",
      "organisation_types",
      "organisations",
      "payment_events",
      "plan_entitlements",
      "plan_prices",
      "plan_versions",
      "plans",
      "provider_sources",
      "provider_types",
      "rate_limit_counters",
      "readiness_assessment_requirements",
      "readiness_assessments",
      "readiness_requirement_claims",
      "readiness_template_requirements",
      "readiness_templates",
      "retention_runs",
      "review_assignments",
      "review_decisions",
      "review_tasks",
      "reviewer_events",
      "reviewer_permissions",
      "reviewers",
      "schema_metadata",
      "schema_metadata_history",
      "sectors",
      "subscription_events",
      "subscriptions",
      "usage_events",
      "user_mfa",
      "users",
    ]);
  });

  it("creates the workflow enums with their full value sets", async () => {
    const rows = await getSqlClient()<{ typname: string; values: string[] }[]>`
      select t.typname, array_agg(e.enumlabel order by e.enumsortorder) as values
      from pg_type t join pg_enum e on e.enumtypid = t.oid
      where t.typname in ('opportunity_status', 'evidence_status', 'application_status', 'membership_role')
      group by t.typname order by t.typname
    `;
    const byName = Object.fromEntries(rows.map((row) => [row.typname, row.values]));
    expect(byName.opportunity_status).toEqual([
      "draft",
      "pending_review",
      "verified",
      "published",
      "suspended",
      "withdrawn",
      "rejected",
      "expired",
      "archived",
    ]);
    expect(byName.evidence_status).toEqual([
      "pending",
      "accepted",
      "rejected",
      "inconclusive",
      "requires_recheck",
      "superseded",
      "stale",
      "unreachable",
    ]);
    expect(byName.membership_role).toEqual([
      "owner",
      "administrator",
      "member",
      "viewer",
    ]);
  });

  it("declares the expected foreign keys with explicit actions", async () => {
    const rows = await getSqlClient()<{ constraint_name: string; delete_rule: string }[]>`
      select rc.constraint_name, rc.delete_rule
      from information_schema.referential_constraints rc
      where rc.constraint_name in (
        'opportunities_provider_id_funding_providers_id_fk',
        'opportunity_sources_opportunity_id_opportunities_id_fk',
        'documents_owner_user_id_users_id_fk',
        'organisation_memberships_organisation_id_organisations_id_fk'
      )
      order by rc.constraint_name
    `;
    const byName = Object.fromEntries(
      rows.map((row) => [row.constraint_name, row.delete_rule]),
    );
    expect(byName.opportunities_provider_id_funding_providers_id_fk).toBe("RESTRICT");
    expect(byName.opportunity_sources_opportunity_id_opportunities_id_fk).toBe("CASCADE");
    expect(byName.documents_owner_user_id_users_id_fk).toBe("CASCADE");
    expect(byName.organisation_memberships_organisation_id_organisations_id_fk).toBe(
      "CASCADE",
    );
  });
});

describe("user and geography constraints", () => {
  it("rejects a duplicate normalised email", async () => {
    await makeUser("ada@example.com");
    const error = await captureError(makeUser("Ada@Example.com".toLowerCase()));
    expect(postgresErrorCode(error)).toBe("23505");
  });

  it("rejects an email that is not normalised", async () => {
    const error = await captureError(
      getDatabase()
        .insert(users)
        .values({ email: "ada@example.com", emailNormalized: "Ada@Example.com" }),
    );
    expect(postgresErrorCode(error)).toBe("23514");
  });

  it("enforces country codes and region uniqueness", async () => {
    const badCountry = await captureError(
      getDatabase()
        .insert(administrativeRegions)
        .values({ countryCode: "ZZ", code: "ZZ-01", name: "Nowhere" }),
    );
    expect(postgresErrorCode(badCountry)).toBe("23503");

    const duplicate = await captureError(
      getDatabase()
        .insert(administrativeRegions)
        .values({ countryCode: "NG", code: "NG-LA", name: "Lagos duplicate" }),
    );
    expect(postgresErrorCode(duplicate)).toBe("23505");
  });

  it("seeds the reference countries without inventing cities", async () => {
    const countryRows = await getDatabase().select().from(countries);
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

    const regionRows = await getDatabase().select().from(administrativeRegions);
    expect(regionRows).toHaveLength(41);
    expect(regionRows.some((row) => row.code === "NG-FC")).toBe(true);

    const cityRows = await getSqlClient()<{ count: number }[]>`
      select count(*)::int as count from cities
    `;
    expect(cityRows[0]?.count).toBe(0);
  });
});

describe("opportunity constraints", () => {
  it("rejects an inverted funding range", async () => {
    const providerId = await makeProvider();
    const error = await captureError(
      getDatabase().insert(opportunities).values({
        slug: "bad-range",
        title: "Bad range",
        summary: "Summary text.",
        description: "Description text.",
        providerId,
        opportunityType: "grant",
        fundingMinMinor: 500,
        fundingMaxMinor: 100,
        currencyCode: "NGN",
      }),
    );
    expect(postgresErrorCode(error)).toBe("23514");
  });

  it("rejects amounts without a currency", async () => {
    const providerId = await makeProvider();
    const error = await captureError(
      getDatabase().insert(opportunities).values({
        slug: "no-currency",
        title: "No currency",
        summary: "Summary text.",
        description: "Description text.",
        providerId,
        opportunityType: "grant",
        fundingMinMinor: 500,
      }),
    );
    expect(postgresErrorCode(error)).toBe("23514");
  });

  it("rejects a closing date before the opening date", async () => {
    const providerId = await makeProvider();
    const error = await captureError(
      getDatabase()
        .insert(opportunities)
        .values({
          slug: "bad-dates",
          title: "Bad dates",
          summary: "Summary text.",
          description: "Description text.",
          providerId,
          opportunityType: "grant",
          opensAt: new Date("2026-06-01T00:00:00Z"),
          closesAt: new Date("2026-05-01T00:00:00Z"),
        }),
    );
    expect(postgresErrorCode(error)).toBe("23514");
  });

  it("rejects duplicate slugs", async () => {
    const providerId = await makeProvider();
    await makeDraftOpportunity(providerId, "same-slug");
    const error = await captureError(makeDraftOpportunity(providerId, "same-slug"));
    expect(postgresErrorCode(error)).toBe("23505");
  });

  it("refuses to publish without accepted evidence", async () => {
    const providerId = await makeProvider();
    const opportunityId = await makeDraftOpportunity(providerId);

    const error = await captureError(
      getDatabase()
        .update(opportunities)
        .set({ status: "published", publishedAt: new Date() })
        .where(eq(opportunities.id, opportunityId)),
    );
    expect(postgresErrorCode(error)).toBe("23514");
    const cause = (error as { cause?: { message?: string } }).cause;
    expect(String(cause?.message)).toContain("accepted source evidence");
  });

  it("refuses an automated verification history entry", async () => {
    const providerId = await makeProvider();
    const opportunityId = await makeDraftOpportunity(providerId);

    const error = await captureError(
      getDatabase().insert(opportunityStatusHistory).values({
        opportunityId,
        fromStatus: "draft",
        toStatus: "verified",
        actorType: "automation",
      }),
    );
    expect(postgresErrorCode(error)).toBe("23514");
  });

  it("allows publication once a human accepted a source", async () => {
    const providerId = await makeProvider();
    const opportunityId = await makeDraftOpportunity(providerId);
    const reviewerId = await makeUser();

    await getDatabase().insert(opportunitySources).values({
      opportunityId,
      sourceUrl: "https://example.com/funding",
      sourceTitle: "Official programme page",
      sourceType: "provider_page",
      retrievedAt: new Date(),
      lastCheckedAt: new Date(),
      status: "accepted",
      reviewerUserId: reviewerId,
      reviewedAt: new Date(),
    });

    await getDatabase()
      .update(opportunities)
      .set({ status: "published", publishedAt: new Date() })
      .where(eq(opportunities.id, opportunityId));

    const [row] = await getDatabase()
      .select({ status: opportunities.status })
      .from(opportunities)
      .where(eq(opportunities.id, opportunityId));
    expect(row?.status).toBe("published");
  });
});

describe("eligibility, document and membership constraints", () => {
  it("requires the payload column that matches the criterion type", async () => {
    const providerId = await makeProvider();
    const opportunityId = await makeDraftOpportunity(providerId);

    const error = await captureError(
      getDatabase().insert(eligibilityCriteria).values({
        opportunityId,
        criterionType: "country",
        countryCode: "NG",
        applicantTypeSlug: "individuals",
      }),
    );
    expect(postgresErrorCode(error)).toBe("23514");
  });

  it("requires exactly one document owner", async () => {
    const userId = await makeUser();

    const noOwner = await captureError(
      getDatabase()
        .insert(documents)
        .values({ categorySlug: "proposal", displayName: "Proposal" }),
    );
    expect(postgresErrorCode(noOwner)).toBe("23514");

    const [organisation] = await getDatabase()
      .insert(organisations)
      .values({
        legalName: "Document Owner Ltd",
        displayName: "Document Owner",
        organisationTypeSlug: "startup",
        countryCode: "NG",
      })
      .returning({ id: organisations.id });
    if (!organisation) throw new Error("organisation insert failed");

    const twoOwners = await captureError(
      getDatabase().insert(documents).values({
        ownerUserId: userId,
        ownerOrganisationId: organisation.id,
        categorySlug: "proposal",
        displayName: "Proposal",
      }),
    );
    expect(postgresErrorCode(twoOwners)).toBe("23514");
  });

  it("permits only one active owner per organisation", async () => {
    const ownerId = await makeUser("owner@example.com");
    const secondId = await makeUser("second@example.com");
    const [organisation] = await getDatabase()
      .insert(organisations)
      .values({
        legalName: "Owner Test Ltd",
        displayName: "Owner Test",
        organisationTypeSlug: "startup",
        countryCode: "NG",
      })
      .returning({ id: organisations.id });
    if (!organisation) throw new Error("organisation insert failed");

    await getDatabase().insert(organisationMemberships).values({
      organisationId: organisation.id,
      userId: ownerId,
      role: "owner",
      status: "active",
      joinedAt: new Date(),
    });

    const error = await captureError(
      getDatabase().insert(organisationMemberships).values({
        organisationId: organisation.id,
        userId: secondId,
        role: "owner",
        status: "active",
        joinedAt: new Date(),
      }),
    );
    expect(postgresErrorCode(error)).toBe("23505");
  });

  it("rejects an applicant profile for a missing user", async () => {
    const error = await captureError(
      getDatabase().insert(applicantProfiles).values({
        userId: crypto.randomUUID(),
        applicantTypeSlug: "individuals",
      }),
    );
    expect(postgresErrorCode(error)).toBe("23503");
  });
});

describe("append-only and updated_at triggers", () => {
  it("rejects updates and deletes on audit events", async () => {
    const [row] = await getDatabase()
      .insert(auditEvents)
      .values({ eventType: "test.event", entityType: "user", entityRef: "abc" })
      .returning({ id: auditEvents.id });
    if (!row) throw new Error("audit insert failed");

    const updateError = await captureError(
      getDatabase()
        .update(auditEvents)
        .set({ eventType: "changed" })
        .where(eq(auditEvents.id, row.id)),
    );
    expect(postgresErrorCode(updateError)).toBe("55000");

    const deleteError = await captureError(
      getDatabase().delete(auditEvents).where(eq(auditEvents.id, row.id)),
    );
    expect(postgresErrorCode(deleteError)).toBe("55000");
  });

  it("maintains updated_at on update", async () => {
    const [organisation] = await getDatabase()
      .insert(organisations)
      .values({
        legalName: "Timestamp Ltd",
        displayName: "Timestamp",
        organisationTypeSlug: "startup",
        countryCode: "NG",
      })
      .returning();
    if (!organisation) throw new Error("organisation insert failed");

    await new Promise((resolve) => setTimeout(resolve, 10));
    const [updated] = await getDatabase()
      .update(organisations)
      .set({ displayName: "Timestamp Updated" })
      .where(eq(organisations.id, organisation.id))
      .returning();

    expect(updated?.updatedAt.getTime()).toBeGreaterThan(
      organisation.updatedAt.getTime(),
    );
  });
});

describe("seed idempotency", () => {
  it("re-running the seed leaves the same reference rows", async () => {
    const before = await getSqlClient()<{ count: number }[]>`
      select count(*)::int as count from funding_categories
    `;
    const counts = await seedReferenceData(getDatabase());
    const after = await getSqlClient()<{ count: number }[]>`
      select count(*)::int as count from funding_categories
    `;

    expect(counts.fundingCategories).toBe(14);
    expect(after[0]?.count).toBe(before[0]?.count);
    expect(after[0]?.count).toBe(14);
  });
});
