import { and, eq, isNull, sql } from 'drizzle-orm';
import { opportunities, organisations } from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { getOrganisationForActor } from '@/modules/organisations/service';
import { listApplications } from '@/modules/workspace/applications';
import { listDocuments } from '@/modules/workspace/documents';
import {
  listEligibilityRequirements,
  publicVisibilityConditions,
  searchPublishedOpportunities,
  type OpportunityDetail,
  type OpportunityListItem,
} from '@/modules/opportunities/repository';
import { resolveOwnerActor } from './clients';
import type { IntegrationPrincipal } from './auth';

/**
 * Response mapping. Each capability returns the minimum a caller needs and
 * nothing more: no internal ids beyond the record's own, no reviewer data, no
 * notes, no financial records, no document bytes.
 */
export type HandlerResult = {
  status: number;
  body: unknown;
  entityType?: string;
  entityId?: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

export function opportunitySummary(row: OpportunityListItem) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    summary: row.summary,
    fundingType: row.fundingType,
    fundingModel: row.fundingModel,
    category: row.categoryName,
    provider: row.providerName,
    currency: row.currencyCode,
    amountMin: row.amountMin,
    amountMax: row.amountMax,
    amountFixed: row.amountFixed,
    amountIsEstimate: row.amountIsEstimate,
    geographicScope: row.geographicScope,
    country: row.countryName,
    region: row.regionName,
    applicantTypes: row.applicantTypes,
    closesAt: iso(row.closesAt),
    deadlineTimezone: row.deadlineTimezone,
    verificationStatus: row.verificationStatus,
    lastVerifiedAt: iso(row.lastVerifiedAt),
  };
}

export function opportunityDetail(
  row: OpportunityDetail,
  requirements: Awaited<ReturnType<typeof listEligibilityRequirements>>,
) {
  return {
    ...opportunitySummary(row),
    description: row.description,
    eligibilitySummary: row.eligibilitySummary,
    opensAt: iso(row.opensAt),
    officialUrl: row.officialUrl,
    sourceName: row.sourceName,
    sourceUrl: row.sourceUrl,
    requirements: requirements.map((requirement) => ({
      kind: requirement.kind,
      label: requirement.label,
      description: requirement.description,
      mandatory: requirement.isMandatory,
      exclusion: requirement.isExclusion,
    })),
  };
}

/** Cursor pagination: an opaque, offset-based cursor. No unbounded export exists. */
export function encodeCursor(offset: number): string {
  return Buffer.from(`v1:${offset}`, 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string | null): number | null {
  if (!cursor) return 0;
  try {
    const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
    const match = /^v1:(\d{1,9})$/.exec(decoded);
    if (!match) return null;
    const offset = Number(match[1]);
    return Number.isInteger(offset) && offset >= 0 ? offset : null;
  } catch {
    return null;
  }
}

export const MAX_PAGE_SIZE = 100;

export async function handleHealth(
  db: AppDatabase,
  principal: IntegrationPrincipal,
): Promise<HandlerResult> {
  let database: 'ok' | 'error' = 'ok';
  try {
    await db.execute(sql`select 1`);
  } catch {
    database = 'error';
  }

  return {
    status: 200,
    body: {
      status: database === 'ok' ? 'ok' : 'degraded',
      database,
      integrationPrincipal: 'active',
      principal: principal.clientSlug,
      scopes: principal.scopes,
      capabilities: principal.scopes.length,
    },
    entityType: 'integration_health',
    entityId: principal.clientId,
  };
}

export async function handleOpportunitiesList(db: AppDatabase, url: URL): Promise<HandlerResult> {
  const limitParam = Number(url.searchParams.get('limit') ?? '25');
  const limit = Number.isFinite(limitParam)
    ? Math.min(Math.max(Math.trunc(limitParam), 1), MAX_PAGE_SIZE)
    : 25;

  const offset = decodeCursor(url.searchParams.get('cursor'));
  if (offset === null || offset % limit !== 0) {
    return { status: 400, body: { error: 'invalid_cursor' } };
  }

  const country = url.searchParams.get('country')?.toUpperCase();
  const result = await searchPublishedOpportunities(
    db,
    {
      ...(url.searchParams.get('query') ? { query: url.searchParams.get('query')! } : {}),
      fundingTypes: [],
      categorySlugs: [],
      countryCodes: country ? [country] : [],
      applicantTypes: [],
      sort: 'deadline',
      page: offset / limit + 1,
    },
    { pageSize: limit },
  );

  const nextOffset = offset + result.items.length;

  return {
    status: 200,
    body: {
      data: result.items.map(opportunitySummary),
      page: { limit, total: result.total, cursor: url.searchParams.get('cursor') },
      nextCursor: nextOffset < result.total ? encodeCursor(nextOffset) : null,
    },
    entityType: 'opportunity',
  };
}

export async function handleOpportunityRead(
  db: AppDatabase,
  identifier: string,
): Promise<HandlerResult> {
  if (!UUID.test(identifier) && !/^[a-z0-9][a-z0-9-]{1,200}$/.test(identifier)) {
    return { status: 404, body: { error: 'not_found' } };
  }

  const [row] = await db
    .select({ id: opportunities.id, slug: opportunities.slug })
    .from(opportunities)
    .where(
      UUID.test(identifier)
        ? and(eq(opportunities.id, identifier), ...publicVisibilityConditions)
        : and(eq(opportunities.slug, identifier), ...publicVisibilityConditions),
    )
    .limit(1);

  if (!row) return { status: 404, body: { error: 'not_found' } };

  const [detail] = await db
    .select()
    .from(opportunities)
    .where(eq(opportunities.id, row.id))
    .limit(1);
  if (!detail) return { status: 404, body: { error: 'not_found' } };

  const requirements = await listEligibilityRequirements(db, row.id);

  // Reuse the catalogue's own detail shape so the API cannot drift from the site.
  const { findPublishedOpportunityBySlug } = await import('@/modules/opportunities/repository');
  const published = await findPublishedOpportunityBySlug(db, row.slug);
  if (!published) return { status: 404, body: { error: 'not_found' } };

  return {
    status: 200,
    body: { data: opportunityDetail(published, requirements) },
    entityType: 'opportunity',
    entityId: row.id,
  };
}

/**
 * Organisation-scoped reads. The principal's own organisation binding is the
 * only organisation it can reach; a different id is a 404, not a 403, so the
 * endpoint cannot be used to probe which organisations exist.
 */
export async function handleOrganisationRead(
  db: AppDatabase,
  principal: IntegrationPrincipal,
  organisationId: string,
): Promise<HandlerResult> {
  if (!principal.organisationId || principal.organisationId !== organisationId) {
    return { status: 404, body: { error: 'not_found' } };
  }

  const actor = await resolveOwnerActor(db, principal.ownerUserId);
  if (!actor) return { status: 403, body: { error: 'forbidden' } };

  // The service takes a slug; the caller sent an id. Resolve, then let the
  // service re-authorise the owner's membership.
  const [record] = await db
    .select({ slug: organisations.slug })
    .from(organisations)
    .where(and(eq(organisations.id, organisationId), isNull(organisations.deletedAt)))
    .limit(1);
  if (!record) return { status: 404, body: { error: 'not_found' } };

  const organisation = await getOrganisationForActor(db, actor, record.slug, 'org.read');
  if (!organisation) return { status: 404, body: { error: 'not_found' } };

  return {
    status: 200,
    body: {
      data: {
        id: organisation.id,
        name: organisation.name,
        slug: organisation.slug,
        type: organisation.type,
        description: organisation.description,
        countryCode: organisation.countryCode,
        websiteUrl: organisation.websiteUrl,
        verified: organisation.verifiedAt !== null,
      },
    },
    entityType: 'organisation',
    entityId: organisation.id,
  };
}

export async function handleApplicationsList(
  db: AppDatabase,
  principal: IntegrationPrincipal,
  organisationId: string,
): Promise<HandlerResult> {
  if (!principal.organisationId || principal.organisationId !== organisationId) {
    return { status: 404, body: { error: 'not_found' } };
  }

  const actor = await resolveOwnerActor(db, principal.ownerUserId);
  if (!actor) return { status: 403, body: { error: 'forbidden' } };

  const applications = await listApplications(db, { actor, organisationId });

  return {
    status: 200,
    body: {
      data: applications.map((application) => ({
        id: application.id,
        status: application.status,
        opportunity: {
          id: application.opportunityId,
          slug: application.slug,
          title: application.title,
          provider: application.providerName,
          fundingType: application.fundingType,
        },
        submittedAt: iso(application.submittedAt),
        createdAt: iso(application.createdAt),
        updatedAt: iso(application.updatedAt),
      })),
      // Stated explicitly so no caller assumes notes or documents came with it.
      excluded: ['notes', 'documents', 'reviewer_comments', 'decisions'],
    },
    entityType: 'application',
  };
}

export async function handleDocumentsList(
  db: AppDatabase,
  principal: IntegrationPrincipal,
): Promise<HandlerResult> {
  if (!principal.organisationId) {
    return { status: 404, body: { error: 'not_found' } };
  }

  const actor = await resolveOwnerActor(db, principal.ownerUserId);
  if (!actor) return { status: 403, body: { error: 'forbidden' } };

  const documents = await listDocuments(db, {
    actor,
    organisationId: principal.organisationId,
  });

  return {
    status: 200,
    body: {
      data: documents.map((document) => ({
        id: document.id,
        fileName: document.fileName,
        mimeType: document.mimeType,
        sizeBytes: document.sizeBytes,
        category: document.category,
        version: document.version,
        applicationTitle: document.applicationTitle,
        createdAt: iso(document.createdAt),
      })),
      // Metadata only: there is no capability that returns file bytes.
      excluded: ['content'],
    },
    entityType: 'document',
  };
}
