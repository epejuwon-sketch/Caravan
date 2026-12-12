import { sql } from 'drizzle-orm';
import { getDb, isDatabaseConfigured } from './client';

const EXPECTED_TABLES = [
  'applicant_profiles',
  'application_checklist_items',
  'application_review_assessments',
  'application_review_comments',
  'application_reviewers',
  'application_reviews',
  'applications',
  'invoice_line_items',
  'invoices',
  'payment_attempts',
  'payment_transactions',
  'payment_webhook_events',
  'auriela_conversations',
  'auriela_messages',
  'audit_events',
  'countries',
  'currencies',
  'dev_email_outbox',
  'eligibility_evaluations',
  'documents',
  'email_verification_tokens',
  'eligibility_requirements',
  'funding_providers',
  'funding_type_definitions',
  'ingestion_candidates',
  'ingestion_jobs',
  'integration_clients',
  'integration_controls',
  'integration_idempotency',
  'integration_nonces',
  'integration_proposed_actions',
  'integration_tokens',
  'notifications',
  'opportunities',
  'opportunity_categories',
  'opportunity_revisions',
  'opportunity_sources',
  'organisation_invitations',
  'organisation_members',
  'organisations',
  'partner_access_grants',
  'password_reset_tokens',
  'provider_accounts',
  'provider_decisions',
  'provider_messages',
  'provider_reviewers',
  'provider_verification_events',
  'rate_limit_buckets',
  'refunds',
  'regions',
  'review_criteria',
  'risk_finding_evidence',
  'risk_findings',
  'saved_opportunities',
  'security_case_activity',
  'security_alert_activity',
  'security_alerts',
  'security_channels',
  'security_deliveries',
  'security_delivery_receipts',
  'security_destinations',
  'security_on_call_entries',
  'security_cases',
  'security_event_processing',
  'security_events',
  'security_policies',
  'security_rule_settings',
  'sessions',
  'source_retrievals',
  'source_verifications',
  'subscription_events',
  'subscription_plans',
  'subscriptions',
  'users',
];

/** Indexes the catalogue depends on; a missing one silently degrades every search. */
const EXPECTED_INDEXES = [
  'application_reviewers_active_key',
  'application_reviews_application_key',
  'review_criteria_organisation_title_key',
  'ingestion_jobs_active_source_key',
  'ingestion_candidates_pending_fingerprint_key',
  'opportunities_search_idx',
  'opportunities_public_newest_idx',
  'opportunities_public_deadline_idx',
  'opportunities_applicant_types_idx',
  // Reporting range scans.
  'applications_created_idx',
  'audit_events_created_idx',
  'payment_attempts_created_idx',
  'payment_transactions_verified_idx',
  // Integration containment: one principal's request history in time order.
  'audit_events_integration_idx',
  'integration_clients_slug_key',
  'integration_tokens_prefix_key',
  'integration_proposed_actions_status_idx',
  // OLAJI: the evaluation queue, the review queue and the retention sweep each
  // degrade to a full scan without their index.
  'security_event_processing_status_idx',
  'risk_findings_review_idx',
  'risk_findings_subject_user_idx',
  'risk_finding_evidence_event_idx',
  'security_events_retention_idx',
  'security_case_activity_case_idx',
  'security_cases_assignee_idx',
  // OLAJI alerting: the delivery sweep, the escalation sweep and the queue.
  'security_alerts_state_idx',
  'security_alerts_priority_idx',
  'risk_findings_outcome_idx',
  'security_rule_settings_key_key',
  'security_alert_activity_alert_idx',
  // OLAJI outbound: the send sweep, the per-alert history and the receipt key.
  'security_deliveries_state_idx',
  'security_deliveries_alert_idx',
  'security_deliveries_idempotency_key',
  'security_delivery_receipts_event_key',
  'security_on_call_entries_order_idx',
  'security_destinations_user_channel_key',
];

async function main(): Promise<void> {
  if (!isDatabaseConfigured()) {
    console.error('DATABASE_URL is not set; cannot verify the live schema.');
    process.exitCode = 1;
    return;
  }

  const db = getDb();
  const rows = await db.execute<{ table_name: string }>(
    sql`select table_name from information_schema.tables where table_schema = 'public' order by table_name`,
  );

  const present = new Set(rows.rows.map((row) => row.table_name));
  const missing = EXPECTED_TABLES.filter((table) => !present.has(table));

  console.log(`Public tables found: ${present.size}`);
  if (missing.length > 0) {
    console.error(`Missing tables: ${missing.join(', ')}`);
    process.exitCode = 1;
    return;
  }

  const indexRows = await db.execute<{ indexname: string }>(
    sql`select indexname from pg_indexes where schemaname = 'public'`,
  );
  const indexes = new Set(indexRows.rows.map((row) => row.indexname));
  const missingIndexes = EXPECTED_INDEXES.filter((index) => !indexes.has(index));

  if (missingIndexes.length > 0) {
    console.error(`Missing indexes: ${missingIndexes.join(', ')}`);
    process.exitCode = 1;
    return;
  }

  console.log('Schema verification passed.');
}

main().catch((error: unknown) => {
  console.error('Schema verification failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
