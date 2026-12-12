import type {
  ingestionCandidateStatus,
  publicationStatus,
  verificationStatus,
} from '@/server/db/schema/enums';

/**
 * The pipeline a record travels through, expressed as one vocabulary for staff.
 *
 * The underlying states are not collapsed: a candidate's status, the
 * opportunity's publication status and its verification status stay separate
 * columns with their own transitions. This module only *names* where a record
 * currently sits, so an operator can read a queue without translating enums.
 */

type CandidateStatus = (typeof ingestionCandidateStatus.enumValues)[number];
type Publication = (typeof publicationStatus.enumValues)[number];
type Verification = (typeof verificationStatus.enumValues)[number];

export const PIPELINE_STAGES = [
  'discovered',
  'imported',
  'reviewed',
  'source_verified',
  'published',
  'expired',
  'withdrawn',
  'rejected',
  'archived',
  'duplicate',
] as const;

export type PipelineStage = (typeof PIPELINE_STAGES)[number];

export const PIPELINE_STAGE_LABELS: Record<PipelineStage, string> = {
  discovered: 'Discovered',
  imported: 'Imported',
  reviewed: 'In review',
  source_verified: 'Source verified',
  published: 'Published',
  expired: 'Expired',
  withdrawn: 'Withdrawn',
  rejected: 'Rejected',
  archived: 'Archived',
  duplicate: 'Duplicate',
};

/**
 * Where a discovered record sits. `discovered` means "a human has not looked at
 * it yet"; nothing leaves this queue without a decision.
 */
export function candidateStage(status: CandidateStatus): PipelineStage {
  switch (status) {
    case 'pending_review':
      return 'discovered';
    case 'promoted':
      return 'imported';
    case 'rejected':
      return 'rejected';
    case 'duplicate':
      return 'duplicate';
  }
}

/**
 * Where an opportunity sits.
 *
 * Approval is not a separate stored state: in CARAVAN's lifecycle, approving a
 * reviewed record *is* the publish transition, and the approval itself is
 * recorded as an `approved` revision. Reporting a distinct "approved" stage
 * here would invent a state the data does not have.
 */
export function opportunityStage(input: {
  publicationStatus: Publication;
  verificationStatus: Verification;
}): PipelineStage {
  switch (input.publicationStatus) {
    case 'draft':
      return 'imported';
    case 'in_review':
      return input.verificationStatus === 'verified' ? 'source_verified' : 'reviewed';
    case 'published':
      return 'published';
    case 'expired':
      return 'expired';
    case 'withdrawn':
      return 'withdrawn';
    case 'rejected':
      return 'rejected';
    case 'archived':
      return 'archived';
  }
}
