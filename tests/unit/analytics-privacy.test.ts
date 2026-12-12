import { describe, expect, it } from 'vitest';
import {
  MIN_AGGREGATE_COHORT,
  canReportCohort,
  suppressSmallCohorts,
} from '@/modules/analytics/privacy';

describe('cohort suppression', () => {
  it('keeps a category exactly at the threshold', () => {
    const result = suppressSmallCohorts([
      { key: 'a', label: 'A', count: MIN_AGGREGATE_COHORT },
      { key: 'b', label: 'B', count: MIN_AGGREGATE_COHORT - 1 },
    ]);
    expect(result.rows).toEqual([{ key: 'a', label: 'A', count: MIN_AGGREGATE_COHORT }]);
    expect(result.suppressedCategories).toBe(1);
    expect(result.suppressedCount).toBe(MIN_AGGREGATE_COHORT - 1);
  });

  it('suppresses every category in a small dataset', () => {
    const result = suppressSmallCohorts([
      { key: 'sme', label: 'SME', count: 1 },
      { key: 'ngo', label: 'NGO', count: 2 },
    ]);
    expect(result.rows).toEqual([]);
    expect(result.suppressedCategories).toBe(2);
    expect(result.suppressedCount).toBe(3);
  });

  it('honours a custom threshold', () => {
    const result = suppressSmallCohorts(
      [
        { key: 'a', label: 'A', count: 2 },
        { key: 'b', label: 'B', count: 9 },
      ],
      3,
    );
    expect(result.rows.map((row) => row.key)).toEqual(['b']);
    expect(result.threshold).toBe(3);
  });

  it('reports whether a single count may be published', () => {
    expect(canReportCohort(0)).toBe(false);
    expect(canReportCohort(MIN_AGGREGATE_COHORT)).toBe(true);
  });
});
