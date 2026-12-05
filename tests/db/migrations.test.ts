import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getMigrationStatus, runMigrations } from "@/modules/database/migrations";

import {
  createConnection,
  createTempDatabase,
  type TempDatabase,
  type TestConnection,
} from "./helpers";

let temp: TempDatabase;
let connection: TestConnection;

beforeAll(async () => {
  temp = await createTempDatabase();
  connection = createConnection(temp.url);
});

afterAll(async () => {
  await connection.client.end({ timeout: 5 });
  await temp.drop();
});

describe("migrations on an empty database", () => {
  it("reports PENDING before any migration runs", async () => {
    const status = await getMigrationStatus(connection.db);
    expect(status.state).toBe("PENDING");
    expect(status.applied).toBe(0);
    expect(status.expected).toBeGreaterThanOrEqual(1);
  });

  it("creates exactly the expected tables", async () => {
    await runMigrations(connection.db);

    const rows = await connection.client<{ table_name: string }[]>`
      select table_name
      from information_schema.tables
      where table_schema = 'public'
      order by table_name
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

  it("reports UP_TO_DATE after migrating", async () => {
    const status = await getMigrationStatus(connection.db);
    expect(status.state).toBe("UP_TO_DATE");
    expect(status.applied).toBe(status.expected);
  });

  it("records applied migrations in the drizzle schema", async () => {
    const rows = await connection.client<{ count: number }[]>`
      select count(*)::int as count from drizzle.__drizzle_migrations
    `;
    const status = await getMigrationStatus(connection.db);
    expect(rows[0]?.count).toBe(status.expected);
  });

  it("is idempotent when run twice", async () => {
    const before = await getMigrationStatus(connection.db);
    await runMigrations(connection.db);
    const after = await getMigrationStatus(connection.db);

    expect(after.state).toBe("UP_TO_DATE");
    expect(after.applied).toBe(before.applied);
  });

  it("creates the foreign key with cascade delete", async () => {
    const rows = await connection.client<
      { delete_rule: string; constraint_type: string }[]
    >`
      select rc.delete_rule, tc.constraint_type
      from information_schema.table_constraints tc
      join information_schema.referential_constraints rc
        on rc.constraint_name = tc.constraint_name
      where tc.table_name = 'schema_metadata_history'
        and tc.constraint_type = 'FOREIGN KEY'
    `;

    expect(rows).toHaveLength(1);
    expect(rows[0]?.delete_rule).toBe("CASCADE");
  });

  it("creates the expected indexes", async () => {
    const rows = await connection.client<{ indexname: string }[]>`
      select indexname from pg_indexes
      where schemaname = 'public' and tablename = 'schema_metadata_history'
      order by indexname
    `;
    expect(rows.map((row) => row.indexname)).toContain(
      "schema_metadata_history_key_changed_at_idx",
    );
  });
});
