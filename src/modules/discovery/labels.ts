import type { CatalogueSort, CatalogueStatus } from './search-params';

export const CATALOGUE_SORT_LABELS: Record<CatalogueSort, string> = {
  relevance: 'Best match',
  deadline: 'Closing soonest',
  newest: 'Newest first',
  oldest: 'Oldest first',
  award_desc: 'Highest award',
  award_asc: 'Lowest award',
};

export const CATALOGUE_STATUS_LABELS: Record<CatalogueStatus, string> = {
  open: 'Open or rolling',
  closing_soon: 'Closing within 30 days',
  rolling: 'Rolling deadline',
  closed: 'Deadline passed',
};

/** Sort options offered when a search term is present. */
export const SEARCH_SORTS: readonly CatalogueSort[] = [
  'relevance',
  'deadline',
  'newest',
  'award_desc',
  'award_asc',
  'oldest',
];

/** Sort options offered without a search term, where relevance is meaningless. */
export const BROWSE_SORTS: readonly CatalogueSort[] = [
  'deadline',
  'newest',
  'award_desc',
  'award_asc',
  'oldest',
];
