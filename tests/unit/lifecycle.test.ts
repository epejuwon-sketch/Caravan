import { describe, expect, it } from 'vitest';
import { publicationStatus } from '@/server/db/schema/enums';
import {
  CRITICAL_FIELDS,
  LIFECYCLE_ACTIONS,
  availableActions,
  canTransition,
  isEditable,
  isFullyEditable,
  nextStatus,
  touchesCriticalFields,
} from '@/modules/opportunities/lifecycle';

describe('opportunity lifecycle', () => {
  it('moves a draft through review to publication', () => {
    expect(nextStatus('draft', 'submit')).toBe('in_review');
    expect(nextStatus('in_review', 'approve')).toBe('published');
    expect(nextStatus('published', 'expire')).toBe('expired');
    expect(nextStatus('published', 'withdraw')).toBe('withdrawn');
  });

  it('returns a rejected submission to the author', () => {
    expect(nextStatus('in_review', 'reject')).toBe('rejected');
    expect(nextStatus('rejected', 'submit')).toBe('in_review');
  });

  it('reopens withdrawn and expired records for review', () => {
    expect(nextStatus('withdrawn', 'submit')).toBe('in_review');
    expect(nextStatus('expired', 'submit')).toBe('in_review');
  });

  it('refuses transitions that skip verification or re-publish silently', () => {
    expect(canTransition('draft', 'approve')).toBe(false);
    expect(canTransition('draft', 'withdraw')).toBe(false);
    expect(canTransition('archived', 'submit')).toBe(false);
    expect(nextStatus('draft', 'approve')).toBeNull();
  });

  it('offers only the actions that exist for each state', () => {
    expect(availableActions('draft')).toEqual(['submit', 'archive']);
    expect(availableActions('in_review')).toEqual(['approve', 'reject', 'withdraw']);
    expect(availableActions('published')).toEqual(['withdraw', 'expire']);
    expect(availableActions('archived')).toEqual([]);
  });

  it('covers every publication status in the transition table', () => {
    for (const status of publicationStatus.enumValues) {
      expect(availableActions(status)).toEqual(
        LIFECYCLE_ACTIONS.filter((action) => canTransition(status, action)),
      );
    }
  });

  it('treats drafts and rejected records as fully editable', () => {
    expect(isFullyEditable('draft')).toBe(true);
    expect(isFullyEditable('rejected')).toBe(true);
    expect(isFullyEditable('published')).toBe(false);
    expect(isEditable('published')).toBe(true);
    expect(isEditable('archived')).toBe(false);
    expect(isEditable('withdrawn')).toBe(false);
  });

  it('detects critical source changes', () => {
    expect(touchesCriticalFields(['closesAt'])).toBe(true);
    expect(touchesCriticalFields(['officialUrl'])).toBe(true);
    expect(touchesCriticalFields(['summary'])).toBe(false);
    expect(touchesCriticalFields(['description'])).toBe(false);
  });

  it('keeps the critical field list stable and non-empty', () => {
    expect(CRITICAL_FIELDS).toContain('title');
    expect(CRITICAL_FIELDS).toContain('sourceId');
    expect(new Set(CRITICAL_FIELDS).size).toBe(CRITICAL_FIELDS.length);
  });
});
