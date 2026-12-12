import { Badge, type BadgeVariant } from '@/components/ui/badge';
import type { ReviewState } from '@/server/db/schema/enums';
import type { ReviewScores } from '@/modules/reviews/scoring';
import { REVIEW_STATE_LABELS } from '@/modules/reviews/state';

const STATE_VARIANTS: Record<ReviewState, BadgeVariant> = {
  assigned: 'muted',
  in_review: 'gold',
  info_requested: 'warning',
  completed: 'positive',
};

export function ReviewStateBadge({ state }: { state: ReviewState | null }) {
  if (!state) return <Badge variant="muted">No review started</Badge>;
  return <Badge variant={STATE_VARIANTS[state]}>{REVIEW_STATE_LABELS[state]}</Badge>;
}

/**
 * Shows the internal scoring result without ever presenting it as a funding
 * probability. Coverage and per-reviewer scores are reported separately because
 * merging them would hide an incomplete assessment.
 */
export function ScorePanel({
  scores,
  reviewerNames,
}: {
  scores: ReviewScores;
  reviewerNames: Record<string, string>;
}) {
  return (
    <div className="space-y-4">
      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-xs tracking-wide text-muted uppercase">Criteria covered</dt>
          <dd className="text-cream">
            {scores.coverage.percent}% of weight
            <span className="block text-xs text-muted">
              {scores.criteriaCount === 0
                ? 'No criteria configured yet.'
                : `${scores.coverage.unassessedRequired.length} required criterion(s) unassessed`}
            </span>
          </dd>
        </div>
        <div>
          <dt className="text-xs tracking-wide text-muted uppercase">Review complete</dt>
          <dd className="text-cream">
            {scores.complete ? 'Yes — every required criterion assessed' : 'No — still incomplete'}
          </dd>
        </div>
        <div>
          <dt className="text-xs tracking-wide text-muted uppercase">
            Mean of complete reviewer scores
          </dt>
          <dd className="text-cream">
            {scores.averageCompletePercent === null
              ? 'Not available'
              : `${scores.averageCompletePercent}%`}
            <span className="block text-xs text-muted">
              Internal preparation score, not a probability of funding.
            </span>
          </dd>
        </div>
      </dl>

      {scores.reviewers.length === 0 ? (
        <p className="text-sm text-muted">
          No assessments recorded yet. A missing assessment is reported as missing, never as a zero.
        </p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {scores.reviewers.map((reviewer) => (
            <li key={reviewer.reviewerUserId} className="py-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-cream">
                  {reviewerNames[reviewer.reviewerUserId] ?? 'Reviewer'}
                </span>
                <span className="text-xs text-muted">
                  {reviewer.weightedPercent === null
                    ? 'No countable verdict yet'
                    : `${reviewer.weightedPercent}% on the criteria they assessed`}
                  {reviewer.unableCount > 0
                    ? ` · ${reviewer.unableCount} marked unable to assess`
                    : ''}
                </span>
              </div>
              {reviewer.missingRequired.length > 0 ? (
                <p className="mt-1 text-xs text-amber-200">
                  Not yet assessed: {reviewer.missingRequired.join(', ')}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function WeightLegend() {
  return (
    <p className="text-xs text-muted">
      Weight is relative importance, 1–5. The score is{' '}
      <span className="text-muted-strong">100 × Σ(weight × verdict value) ÷ Σ(weight)</span> over
      the criteria a reviewer assessed, where meets = 1, partially meets = 0.5 and does not meet =
      0. “Unable to assess” and missing assessments are excluded, not counted as zero.
    </p>
  );
}
