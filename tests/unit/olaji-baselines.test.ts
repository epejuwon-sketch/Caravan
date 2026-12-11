import { describe, expect, it } from 'vitest';
import {
  BASELINE_LIMITS,
  describeWindow,
  median,
  standardDeviation,
  startOfUtcDay,
  summariseBaseline,
  windowBounds,
} from '@/modules/olaji/baselines';

/**
 * Baseline arithmetic is the part of anomaly detection that a reviewer relies
 * on without seeing. These tests pin the two properties that matter: a thin
 * sample never becomes a baseline, and the numbers are plain arithmetic that
 * anyone can recompute from the same counts.
 */

const options = { metricKey: 'failed_sign_in', subjectId: 'subject-1', windowMinutes: 60 };

describe('summariseBaseline', () => {
  it('refuses to describe a pattern from too little history', () => {
    const baseline = summariseBaseline([1, 0, 2, 1], options);
    expect(baseline.status).toBe('insufficient_sample');
    expect(baseline.summary).toBeNull();
    expect(baseline.explanation).toContain('4 window');
  });

  it('reports a subject with no activity as having no pattern, not as an anomaly', () => {
    const baseline = summariseBaseline(new Array(30).fill(0), options);
    expect(baseline.status).toBe('no_activity');
    expect(baseline.summary).toBeNull();
  });

  it('reports insufficient sample when the windows are many but the events are few', () => {
    const counts = new Array(30).fill(0);
    counts[0] = 3;
    const baseline = summariseBaseline(counts, options);
    expect(baseline.status).toBe('insufficient_sample');
    expect(baseline.explanation).toContain('too little history');
  });

  it('computes mean, median and an ordinary upper bound from the counts', () => {
    const counts = [0, 0, 1, 0, 2, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 2, 0];
    const baseline = summariseBaseline(counts, options);

    expect(baseline.status).toBe('ready');
    const summary = baseline.summary!;
    expect(summary.sampleWindows).toBe(20);
    expect(summary.sampleEvents).toBe(10);
    expect(summary.windowMean).toBeCloseTo(0.5, 1);
    expect(summary.windowMedian).toBe(0);
    expect(summary.windowMax).toBe(2);

    // The bound is never below the median, so a quiet subject still has a
    // floor of zero and a single event is not called a deviation on its own.
    expect(summary.upperBound).toBeGreaterThanOrEqual(summary.windowMedian);
    expect(baseline.explanation).toContain('20 windows');
  });

  it('never puts the ordinary band below the busiest window already seen', () => {
    const spiky = new Array(60).fill(0);
    spiky[3] = 9;
    spiky[31] = 9;
    const baseline = summariseBaseline(spiky, options);
    expect(baseline.summary!.upperBound).toBeGreaterThanOrEqual(9);
    expect(baseline.summary!.windowMax).toBe(9);
  });

  it('produces the same numbers for the same counts', () => {
    const counts = [0, 1, 0, 4, 0, 0, 2, 1, 0, 3, 0, 0, 1, 0, 0, 2];
    const first = summariseBaseline(counts, options);
    const second = summariseBaseline([...counts], options);
    expect(second.summary).toEqual(first.summary);
    expect(second.explanation).toBe(first.explanation);
  });

  it('names the window in words rather than in minutes alone', () => {
    const hourly = summariseBaseline(new Array(20).fill(2), { ...options, windowMinutes: 60 });
    const daily = summariseBaseline(new Array(20).fill(2), { ...options, windowMinutes: 1440 });
    expect(hourly.explanation).toContain('an hour');
    expect(daily.explanation).toContain('a day');
  });
});

describe('statistics helpers', () => {
  it('takes the middle value for odd counts and the midpoint for even ones', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([])).toBe(0);
  });

  it('returns zero spread for a single observation instead of NaN', () => {
    expect(standardDeviation([5], 5)).toBe(0);
    expect(standardDeviation([2, 4], 3)).toBeCloseTo(Math.SQRT2, 6);
  });

  it('describes a window in the largest whole unit that fits', () => {
    expect(describeWindow(60)).toBe('an hour');
    expect(describeWindow(180)).toBe('3 hours');
    expect(describeWindow(1440)).toBe('a day');
    expect(describeWindow(2880)).toBe('2 days');
    expect(describeWindow(90)).toBe('90 minutes');
  });

  it('snaps to UTC midnight without changing the day', () => {
    const instant = new Date('2026-02-03T17:45:12.500Z');
    expect(startOfUtcDay(instant).toISOString()).toBe('2026-02-03T00:00:00.000Z');
  });
});

describe('windowBounds', () => {
  it('ends the baseline where the observation starts, so nothing is counted twice', () => {
    const now = new Date('2026-03-10T12:00:00.000Z');
    const bounds = windowBounds({ now, observationMinutes: 60, baselineDays: 28 });

    expect(bounds.observationEnd.getTime()).toBe(now.getTime());
    expect(bounds.observationStart.getTime()).toBe(now.getTime() - 60 * 60_000);
    expect(bounds.baselineEnd.getTime()).toBe(bounds.observationStart.getTime());
    expect(bounds.baselineStart.getTime()).toBeLessThan(bounds.baselineEnd.getTime());
    expect(bounds.baselineStart.getUTCHours()).toBe(0);
    expect(bounds.baselineStart.getUTCMinutes()).toBe(0);
  });

  it('counts whole windows and never returns a zero-length baseline', () => {
    const bounds = windowBounds({
      now: new Date('2026-03-10T12:00:00.000Z'),
      observationMinutes: 24 * 60,
      baselineDays: 28,
    });
    expect(bounds.windowCount).toBeGreaterThanOrEqual(BASELINE_LIMITS.minWindows);
  });
});
