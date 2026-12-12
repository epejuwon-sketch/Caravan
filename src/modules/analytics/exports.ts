/**
 * Report exports.
 *
 * Every export is built from the same authorised loaders the pages use, so an
 * export cannot contain a row the viewer could not see on screen. The route
 * handler only streams what this module returns.
 *
 * A successful export writes one audit event containing the report key, the row
 * count and the range label. It never writes the rows themselves.
 */
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  applications,
  countries,
  fundingProviders,
  opportunities,
  opportunities as opportunitiesTable,
} from '@/server/db/schema';
import { recordAuditEvent } from '@/modules/audit/audit';
import type { Actor } from '@/modules/identity/permissions';
import { canOrganisation, canPlatform, getOrganisationRole } from '@/modules/identity/permissions';
import { getOrganisationForActor } from '@/modules/organisations/service';
import { getProviderContext } from '@/modules/provider/access';
import { publicVisibilityConditions } from '@/modules/opportunities/repository';
import { FUNDING_TYPE_LABELS } from '@/modules/opportunities/labels';
import { APPLICATION_STATUS_LABELS } from '@/modules/workspace/status';
import { csvFileName, MAX_EXPORT_ROWS, toCsv, type CsvColumn } from './csv';
import { loadDataQuality } from './data-quality';
import { loadPlatformAnalytics } from './platform';
import type { AnalyticsRange } from './range';

export const EXPORT_REPORTS = [
  'catalogue',
  'applications',
  'organisation-applications',
  'provider-programmes',
  'platform-operations',
  'data-quality',
] as const;

export type ExportReportKey = (typeof EXPORT_REPORTS)[number];

export const EXPORT_REPORT_LABELS: Record<ExportReportKey, string> = {
  catalogue: 'Public opportunity catalogue',
  applications: 'My applications',
  'organisation-applications': 'Organisation applications',
  'provider-programmes': 'Provider programmes',
  'platform-operations': 'Platform operations',
  'data-quality': 'Data quality findings',
};

export type ExportRequest = {
  actor: Actor;
  report: ExportReportKey;
  range: AnalyticsRange;
  organisationSlug?: string | null;
  now?: Date;
};

export type ExportResult =
  | { ok: true; fileName: string; csv: string; rowCount: number; reportLabel: string }
  | { ok: false; status: 400 | 401 | 403 | 404 | 422; error: string };

type BuiltReport = { columns: CsvColumn[]; rows: Record<string, unknown>[]; fileParts: string[] };

function isReportKey(value: string): value is ExportReportKey {
  return (EXPORT_REPORTS as readonly string[]).includes(value);
}

export function parseExportReport(value: string): ExportReportKey | null {
  return isReportKey(value) ? value : null;
}

async function buildCatalogue(db: AppDatabase, range: AnalyticsRange): Promise<BuiltReport> {
  const rows = await db
    .select({
      slug: opportunities.slug,
      title: opportunities.title,
      provider: fundingProviders.name,
      country: countries.name,
      fundingType: opportunities.fundingType,
      currency: opportunities.currencyCode,
      amountMin: opportunities.amountMin,
      amountMax: opportunities.amountMax,
      amountFixed: opportunities.amountFixed,
      amountIsEstimate: opportunities.amountIsEstimate,
      closesAt: opportunities.closesAt,
      publishedAt: opportunities.publishedAt,
      lastVerifiedAt: opportunities.lastVerifiedAt,
      officialUrl: opportunities.officialUrl,
    })
    .from(opportunities)
    .leftJoin(fundingProviders, eq(fundingProviders.id, opportunities.providerId))
    .leftJoin(countries, eq(countries.code, opportunities.countryCode))
    .where(
      and(
        ...publicVisibilityConditions,
        range.start ? sql`${opportunities.publishedAt} >= ${range.start}` : sql`true`,
        sql`${opportunities.publishedAt} < ${range.endExclusive}`,
      ),
    )
    .orderBy(desc(opportunities.publishedAt))
    .limit(MAX_EXPORT_ROWS + 1);

  return {
    columns: [
      { key: 'slug', label: 'Slug' },
      { key: 'title', label: 'Title' },
      { key: 'provider', label: 'Provider' },
      { key: 'country', label: 'Country' },
      { key: 'fundingType', label: 'Funding type' },
      { key: 'currency', label: 'Currency' },
      { key: 'amountMin', label: 'Amount min' },
      { key: 'amountMax', label: 'Amount max' },
      { key: 'amountFixed', label: 'Amount fixed' },
      { key: 'amountIsEstimate', label: 'Amount is indicative' },
      { key: 'closesAt', label: 'Closes at (UTC)' },
      { key: 'publishedAt', label: 'Published at (UTC)' },
      { key: 'lastVerifiedAt', label: 'Last verified at (UTC)' },
      { key: 'officialUrl', label: 'Official URL' },
    ],
    rows: rows.map((row) => ({
      ...row,
      fundingType: FUNDING_TYPE_LABELS[row.fundingType] ?? row.fundingType,
    })),
    fileParts: ['catalogue', range.preset],
  };
}

async function buildApplications(
  db: AppDatabase,
  range: AnalyticsRange,
  actor: Actor,
): Promise<BuiltReport> {
  const rows = await db
    .select({
      applicationId: applications.id,
      opportunity: opportunitiesTable.title,
      slug: opportunitiesTable.slug,
      status: applications.status,
      internalDeadlineAt: applications.internalDeadlineAt,
      closesAt: opportunitiesTable.closesAt,
      submittedAt: applications.submittedAt,
      createdAt: applications.createdAt,
      updatedAt: applications.updatedAt,
    })
    .from(applications)
    .innerJoin(opportunitiesTable, eq(opportunitiesTable.id, applications.opportunityId))
    .where(
      and(
        eq(applications.applicantUserId, actor.userId),
        isNull(applications.organisationId),
        isNull(applications.deletedAt),
      ),
    )
    .orderBy(desc(applications.updatedAt))
    .limit(MAX_EXPORT_ROWS + 1);

  return {
    columns: [
      { key: 'applicationId', label: 'Application' },
      { key: 'opportunity', label: 'Opportunity' },
      { key: 'slug', label: 'Opportunity slug' },
      { key: 'status', label: 'Status' },
      { key: 'internalDeadlineAt', label: 'Internal deadline (UTC)' },
      { key: 'closesAt', label: 'Opportunity closes (UTC)' },
      { key: 'submittedAt', label: 'Submitted at (UTC)' },
      { key: 'createdAt', label: 'Created at (UTC)' },
      { key: 'updatedAt', label: 'Updated at (UTC)' },
    ],
    rows: rows.map((row) => ({
      ...row,
      status: APPLICATION_STATUS_LABELS[row.status] ?? row.status,
    })),
    fileParts: ['applications', range.preset],
  };
}

async function buildOrganisationApplications(
  db: AppDatabase,
  range: AnalyticsRange,
  actor: Actor,
  slug: string | null | undefined,
): Promise<BuiltReport | { error: string; status: 400 | 403 | 404 }> {
  if (!slug) return { error: 'An organisation is required for this report.', status: 400 };
  const organisation = await getOrganisationForActor(db, actor, slug);
  if (!organisation) return { error: 'Organisation not found.', status: 404 };

  const role = getOrganisationRole(actor, organisation.id);
  if (!role || !canOrganisation(role, 'org.applications.read')) {
    return { error: 'You do not have application access for this organisation.', status: 403 };
  }

  const rows = await db
    .select({
      applicationId: applications.id,
      opportunity: opportunitiesTable.title,
      slug: opportunitiesTable.slug,
      status: applications.status,
      createdAt: applications.createdAt,
      submittedAt: applications.submittedAt,
      updatedAt: applications.updatedAt,
    })
    .from(applications)
    .innerJoin(opportunitiesTable, eq(opportunitiesTable.id, applications.opportunityId))
    .where(and(eq(applications.organisationId, organisation.id), isNull(applications.deletedAt)))
    .orderBy(desc(applications.updatedAt))
    .limit(MAX_EXPORT_ROWS + 1);

  return {
    columns: [
      { key: 'applicationId', label: 'Application' },
      { key: 'opportunity', label: 'Opportunity' },
      { key: 'slug', label: 'Opportunity slug' },
      { key: 'status', label: 'Status' },
      { key: 'createdAt', label: 'Created at (UTC)' },
      { key: 'submittedAt', label: 'Submitted at (UTC)' },
      { key: 'updatedAt', label: 'Updated at (UTC)' },
    ],
    rows: rows.map((row) => ({
      ...row,
      status: APPLICATION_STATUS_LABELS[row.status] ?? row.status,
    })),
    fileParts: ['organisation-applications', organisation.slug, range.preset],
  };
}

async function buildProviderProgrammes(
  db: AppDatabase,
  range: AnalyticsRange,
  actor: Actor,
  slug: string | null | undefined,
  now: Date,
): Promise<BuiltReport | { error: string; status: 400 | 403 | 404 }> {
  if (!slug) return { error: 'A provider organisation is required for this report.', status: 400 };
  const context = await getProviderContext(db, actor, slug, 'provider.read', now);
  if (!context) return { error: 'Provider account not found.', status: 404 };

  const rows = await db
    .select({
      slug: opportunities.slug,
      title: opportunities.title,
      publicationStatus: opportunities.publicationStatus,
      verificationStatus: opportunities.verificationStatus,
      fundingType: opportunities.fundingType,
      currency: opportunities.currencyCode,
      closesAt: opportunities.closesAt,
      publishedAt: opportunities.publishedAt,
      lastVerifiedAt: opportunities.lastVerifiedAt,
      updatedAt: opportunities.updatedAt,
    })
    .from(opportunities)
    .where(
      and(
        eq(opportunities.ownerOrganisationId, context.organisation.id),
        isNull(opportunities.deletedAt),
      ),
    )
    .orderBy(desc(opportunities.updatedAt))
    .limit(MAX_EXPORT_ROWS + 1);

  return {
    columns: [
      { key: 'slug', label: 'Slug' },
      { key: 'title', label: 'Title' },
      { key: 'publicationStatus', label: 'Publication status' },
      { key: 'verificationStatus', label: 'Verification status' },
      { key: 'fundingType', label: 'Funding type' },
      { key: 'currency', label: 'Currency' },
      { key: 'closesAt', label: 'Closes at (UTC)' },
      { key: 'publishedAt', label: 'Published at (UTC)' },
      { key: 'lastVerifiedAt', label: 'Last verified at (UTC)' },
      { key: 'updatedAt', label: 'Updated at (UTC)' },
    ],
    rows: rows.map((row) => ({
      ...row,
      fundingType: FUNDING_TYPE_LABELS[row.fundingType] ?? row.fundingType,
    })),
    fileParts: ['provider-programmes', context.organisation.slug, range.preset],
  };
}

async function buildPlatformOperations(
  db: AppDatabase,
  range: AnalyticsRange,
  actor: Actor,
  now: Date,
): Promise<BuiltReport | { error: string; status: 403 }> {
  if (!canPlatform(actor.platformRole, 'platform.analytics.read')) {
    return { error: 'Platform analytics is limited to staff.', status: 403 };
  }
  const analytics = await loadPlatformAnalytics(db, { actor, range, now });
  const rows: Record<string, unknown>[] = [];

  const push = (section: string, metric: string, value: number, source: string) =>
    rows.push({ section, metric, value, source });

  push('Catalogue', 'Published opportunities', analytics.catalogue.published, 'opportunities');
  push('Catalogue', 'Sources verified', analytics.catalogue.sourcesVerified, 'opportunity_sources');
  push(
    'Catalogue',
    'Sources unverified',
    analytics.catalogue.sourcesUnverified,
    'opportunity_sources',
  );
  push(
    'Catalogue',
    'Sources pending review',
    analytics.catalogue.sourcesPendingReview,
    'opportunity_sources',
  );
  push(
    'Catalogue',
    'Sources not fetched in 30 days',
    analytics.catalogue.sourcesStale,
    'opportunity_sources',
  );
  push(
    'Catalogue',
    'Opportunities awaiting review',
    analytics.catalogue.opportunitiesAwaitingReview,
    'opportunities',
  );
  push(
    'Catalogue',
    'Expired but published',
    analytics.catalogue.expiredButPublished,
    'opportunities',
  );
  push(
    'Catalogue',
    'Ingestion leads pending review',
    analytics.catalogue.ingestionCandidatesPending,
    'ingestion_candidates',
  );
  push('People', 'Users', analytics.people.users.total, 'users');
  push('People', 'Active users', analytics.people.users.active, 'users');
  push('People', 'Organisations', analytics.people.organisations.total, 'organisations');
  push(
    'People',
    'Verified organisations',
    analytics.people.organisations.verified,
    'organisations',
  );
  push('People', 'Active memberships', analytics.people.memberships.active, 'organisation_members');
  push(
    'Workflow',
    'Open application reviews',
    analytics.workflows.applicationReviews.open,
    'application_reviews',
  );
  push(
    'Workflow',
    'Provider verifications pending',
    analytics.workflows.providerVerificationsPending,
    'provider_accounts',
  );
  push(
    'Workflow',
    'Applications created in range',
    analytics.workflows.applications.createdInRange,
    'applications',
  );

  if (analytics.finance) {
    for (const row of analytics.finance.transactions.byCurrency) {
      push(
        'Finance',
        `Verified payments (${row.currencyCode})`,
        row.verifiedMinor,
        'payment_transactions',
      );
      push(
        'Finance',
        `Reversed payments (${row.currencyCode})`,
        row.reversedMinor,
        'payment_transactions',
      );
      push('Finance', `Refunds (${row.currencyCode})`, row.refundedMinor, 'refunds');
      push(
        'Finance',
        `Net recorded (${row.currencyCode})`,
        row.netMinor,
        'payment_transactions / refunds',
      );
    }
  }

  return {
    columns: [
      { key: 'section', label: 'Section' },
      { key: 'metric', label: 'Metric' },
      { key: 'value', label: 'Value' },
      { key: 'source', label: 'Source table' },
    ],
    rows,
    fileParts: ['platform-operations', range.preset],
  };
}

async function buildDataQuality(
  db: AppDatabase,
  range: AnalyticsRange,
  now: Date,
): Promise<BuiltReport> {
  const report = await loadDataQuality(db, { now });
  const rows = report.issues.flatMap((issue) =>
    issue.samples.map((sample) => ({
      issue: issue.title,
      severity: issue.severity,
      findings: issue.count,
      recordSlug: sample.slug,
      recordTitle: sample.title,
      action: issue.href,
    })),
  );

  return {
    columns: [
      { key: 'issue', label: 'Finding' },
      { key: 'severity', label: 'Severity' },
      { key: 'findings', label: 'Records affected' },
      { key: 'recordSlug', label: 'Example slug' },
      { key: 'recordTitle', label: 'Example title' },
      { key: 'action', label: 'Where to fix' },
    ],
    rows,
    fileParts: ['data-quality', range.preset],
  };
}

export async function buildExport(db: AppDatabase, request: ExportRequest): Promise<ExportResult> {
  const now = request.now ?? new Date();
  let built: BuiltReport | { error: string; status: 400 | 403 | 404 };

  switch (request.report) {
    case 'catalogue':
      built = await buildCatalogue(db, request.range);
      break;
    case 'applications':
      built = await buildApplications(db, request.range, request.actor);
      break;
    case 'organisation-applications':
      built = await buildOrganisationApplications(
        db,
        request.range,
        request.actor,
        request.organisationSlug,
      );
      break;
    case 'provider-programmes':
      built = await buildProviderProgrammes(
        db,
        request.range,
        request.actor,
        request.organisationSlug,
        now,
      );
      break;
    case 'platform-operations':
      built = await buildPlatformOperations(db, request.range, request.actor, now);
      break;
    case 'data-quality':
      if (!canPlatform(request.actor.platformRole, 'platform.analytics.read')) {
        built = { error: 'Data quality review is limited to staff.', status: 403 };
      } else {
        built = await buildDataQuality(db, request.range, now);
      }
      break;
  }

  if ('error' in built) {
    return { ok: false, status: built.status, error: built.error };
  }

  if (built.rows.length > MAX_EXPORT_ROWS) {
    return {
      ok: false,
      status: 422,
      error: `This report has more than ${MAX_EXPORT_ROWS} rows. Narrow the date range and try again.`,
    };
  }

  const csv = toCsv(built.columns, built.rows);
  const reportLabel = EXPORT_REPORT_LABELS[request.report];

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: request.actor.userId,
    action: 'analytics.export',
    entityType: 'analytics_report',
    metadata: {
      report: request.report,
      rows: built.rows.length,
      range: request.range.label,
      organisationSlug: request.organisationSlug ?? null,
    },
  });

  return {
    ok: true,
    fileName: csvFileName([...built.fileParts, 'export'], now),
    csv,
    rowCount: built.rows.length,
    reportLabel,
  };
}
