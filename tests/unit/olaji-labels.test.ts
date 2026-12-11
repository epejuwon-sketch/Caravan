import { describe, expect, it } from 'vitest';
import { SECURITY_EVENT_CATEGORIES } from '@/modules/olaji/catalogue';
import {
  CASE_STATUS_LABELS,
  CATEGORY_LABELS,
  LEVEL_LABELS,
  PROCESSING_STATUS_LABELS,
  REVIEW_STATUS_LABELS,
  TRUST_LABELS,
  categoryLabel,
  eventTypeLabel,
} from '@/modules/olaji/labels';

describe('OLAJI labels', () => {
  it('labels every category with words, never the raw key', () => {
    for (const category of SECURITY_EVENT_CATEGORIES) {
      const label = categoryLabel(category);
      expect(label.length).toBeGreaterThan(3);
      expect(label).not.toBe(category);
      expect(label).not.toMatch(/_/);
    }
  });

  it('labels every enum value', () => {
    for (const labels of [
      CATEGORY_LABELS,
      TRUST_LABELS,
      LEVEL_LABELS,
      REVIEW_STATUS_LABELS,
      CASE_STATUS_LABELS,
      PROCESSING_STATUS_LABELS,
    ]) {
      for (const value of Object.values(labels)) {
        expect(value.length).toBeGreaterThan(2);
      }
    }
  });

  it('turns a dotted event type into a sentence', () => {
    expect(eventTypeLabel('identity.sign_in_failed')).toBe('Sign in failed');
    expect(eventTypeLabel('abuse.observation_pressure')).toBe('Observation pressure');
    expect(eventTypeLabel('payment.verified')).toBe('Verified');
  });

  it('falls back rather than printing nothing', () => {
    expect(eventTypeLabel('unknown')).toBe('Unknown');
  });
});
