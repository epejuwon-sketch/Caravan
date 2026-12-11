import type { sourceAccessMethod, sourceKind } from '@/server/db/schema/enums';

type SourceKind = (typeof sourceKind.enumValues)[number];
type SourceAccessMethod = (typeof sourceAccessMethod.enumValues)[number];

export const SOURCE_KIND_LABELS: Record<SourceKind, string> = {
  official_website: 'Official website',
  official_portal: 'Official portal',
  public_api: 'Public API',
  partner_feed: 'Partner feed',
  manual_submission: 'Manual submission',
};

export const SOURCE_ACCESS_METHOD_LABELS: Record<SourceAccessMethod, string> = {
  manual: 'Manual entry by staff',
  http_page: 'Web page (links only)',
  json_feed: 'JSON feed',
  rss_feed: 'RSS or Atom feed',
  official_api: 'Official API',
};

export const VERIFICATION_STATUS_LABELS: Record<string, string> = {
  unverified: 'Unverified',
  pending_review: 'Pending review',
  verified: 'Verified',
  stale: 'Stale — reverify',
  rejected: 'Rejected',
};

export const JOB_STATUS_LABELS: Record<string, string> = {
  queued: 'Queued',
  running: 'Running',
  completed: 'Completed',
  partially_completed: 'Completed with skips',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

export const RETRIEVAL_OUTCOME_LABELS: Record<string, string> = {
  succeeded: 'Retrieved',
  not_modified: 'Unchanged',
  failed: 'Failed',
  blocked: 'Blocked by policy',
};

export const CANDIDATE_STATUS_LABELS: Record<string, string> = {
  pending_review: 'Awaiting review',
  promoted: 'Imported as a draft',
  rejected: 'Rejected',
  duplicate: 'Merged as duplicate',
};

export const DUPLICATE_STRENGTH_LABELS: Record<string, string> = {
  canonical_url: 'Same official URL',
  provider_and_title: 'Same provider and title',
  similar_title: 'Similar title',
};
