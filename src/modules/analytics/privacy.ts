/**
 * Privacy rules for analytics.
 *
 * A breakdown that could identify a person (for example "applications by
 * organisation type" on the platform dashboard) is only published when a
 * category holds at least `MIN_AGGREGATE_COHORT` records. Smaller categories
 * are removed and their total is reported as a single suppressed figure, so the
 * report stays truthful without describing one or two people.
 *
 * The threshold applies to *aggregate* views of other people's data. An
 * authorised individual view (a user's own applications, an organisation's own
 * records) is not suppressed: the viewer is entitled to see their own rows.
 */
export const MIN_AGGREGATE_COHORT = 5;

export type CohortRow = { key: string; label: string; count: number };

export type SuppressedBreakdown = {
  rows: CohortRow[];
  /** How many categories were hidden. */
  suppressedCategories: number;
  /** The combined count those hidden categories hold. */
  suppressedCount: number;
  threshold: number;
};

export function canReportCohort(count: number, threshold = MIN_AGGREGATE_COHORT): boolean {
  return count >= threshold;
}

export function suppressSmallCohorts(
  rows: readonly CohortRow[],
  threshold = MIN_AGGREGATE_COHORT,
): SuppressedBreakdown {
  const visible: CohortRow[] = [];
  let suppressedCategories = 0;
  let suppressedCount = 0;

  for (const row of rows) {
    if (canReportCohort(row.count, threshold)) {
      visible.push(row);
    } else {
      suppressedCategories += 1;
      suppressedCount += row.count;
    }
  }

  return { rows: visible, suppressedCategories, suppressedCount, threshold };
}
