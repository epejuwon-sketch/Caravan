import { DatabaseNotConfiguredError, getDb } from '@/server/db/client';
import type { AppDatabase } from '@/server/db/types';
import type { CatalogueSearch } from '@/modules/discovery/search-params';
import {
  countPublishedOpportunities,
  findPublishedOpportunityBySlug,
  listCatalogueFacets,
  listEligibilityRequirements,
  searchPublishedOpportunities,
  type CatalogueFacets,
  type EligibilityRequirement,
  type OpportunityDetail,
  type OpportunityListItem,
} from './repository';

export type CatalogueOutcome =
  | {
      status: 'ok';
      opportunities: OpportunityListItem[];
      total: number;
      page: number;
      pageSize: number;
      facets: CatalogueFacets;
    }
  | { status: 'unconfigured' }
  | { status: 'unavailable' };

export type OpportunityOutcome =
  | { status: 'ok'; opportunity: OpportunityDetail; requirements: EligibilityRequirement[] }
  | { status: 'not_found' }
  | { status: 'unconfigured' }
  | { status: 'unavailable' };

function logFailure(scope: string, error: unknown): void {
  // Operational detail stays server-side; no connection strings or row data are logged.
  console.error(`[opportunities] ${scope} failed`, {
    name: error instanceof Error ? error.name : 'UnknownError',
  });
}

export async function loadCatalogue(
  search: CatalogueSearch,
  db: AppDatabase | null = null,
): Promise<CatalogueOutcome> {
  try {
    const database = db ?? getDb();
    const [result, facets] = await Promise.all([
      searchPublishedOpportunities(database, search),
      listCatalogueFacets(database),
    ]);
    return {
      status: 'ok',
      opportunities: result.items,
      total: result.total,
      page: result.page,
      pageSize: result.pageSize,
      facets,
    };
  } catch (error) {
    if (error instanceof DatabaseNotConfiguredError) {
      return { status: 'unconfigured' };
    }
    logFailure('catalogue query', error);
    return { status: 'unavailable' };
  }
}

export async function loadOpportunity(
  slug: string,
  db: AppDatabase | null = null,
): Promise<OpportunityOutcome> {
  try {
    const database = db ?? getDb();
    const opportunity = await findPublishedOpportunityBySlug(database, slug);
    if (!opportunity) {
      return { status: 'not_found' };
    }
    const requirements = await listEligibilityRequirements(database, opportunity.id);
    return { status: 'ok', opportunity, requirements };
  } catch (error) {
    if (error instanceof DatabaseNotConfiguredError) {
      return { status: 'unconfigured' };
    }
    logFailure('opportunity lookup', error);
    return { status: 'unavailable' };
  }
}

export type PlatformStatus = {
  catalogue: 'live' | 'unconfigured' | 'unavailable';
  publishedOpportunities: number | null;
};

/** Real platform state for the public status panel. Never returns fabricated counts. */
export async function loadPlatformStatus(db: AppDatabase | null = null): Promise<PlatformStatus> {
  try {
    const database = db ?? getDb();
    const publishedOpportunities = await countPublishedOpportunities(database);
    return { catalogue: 'live', publishedOpportunities };
  } catch (error) {
    if (error instanceof DatabaseNotConfiguredError) {
      return { catalogue: 'unconfigured', publishedOpportunities: null };
    }
    logFailure('platform status', error);
    return { catalogue: 'unavailable', publishedOpportunities: null };
  }
}
