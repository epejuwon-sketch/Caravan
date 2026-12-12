import { describe, expect, it } from 'vitest';
import {
  buildChecklistDrafts,
  computeProgress,
  detectRequirementDrift,
  fingerprintRequirement,
  isDocumentKind,
  isQuestionKind,
  missingRequirements,
  type ChecklistItemLike,
  type ChecklistRequirement,
} from '@/modules/workspace/checklist';

const requirement = (overrides: Partial<ChecklistRequirement> = {}): ChecklistRequirement => ({
  id: 'req-1',
  kind: 'required_document',
  label: 'Audited accounts',
  description: 'Last two financial years.',
  isMandatory: true,
  isExclusion: false,
  structured: null,
  sortOrder: 1,
  ...overrides,
});

const item = (overrides: Partial<ChecklistItemLike> = {}): ChecklistItemLike => ({
  id: 'item-1',
  source: 'opportunity_requirement',
  requirementId: 'req-1',
  sourceFingerprint: fingerprintRequirement(requirement()),
  title: 'Audited accounts',
  isMandatory: true,
  isDone: false,
  ...overrides,
});

describe('checklist construction', () => {
  it('turns stated requirements into items that carry their origin', () => {
    const drafts = buildChecklistDrafts([requirement()]);

    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({
      source: 'opportunity_requirement',
      requirementId: 'req-1',
      title: 'Audited accounts',
      isMandatory: true,
    });
    expect(drafts[0]!.sourceFingerprint).toBe(fingerprintRequirement(requirement()));
  });

  it('orders items by the record’s own order, not by label', () => {
    const drafts = buildChecklistDrafts([
      requirement({ id: 'b', label: 'Second', sortOrder: 2 }),
      requirement({ id: 'a', label: 'First', sortOrder: 1 }),
    ]);
    expect(drafts.map((draft) => draft.title)).toEqual(['First', 'Second']);
    expect(drafts.map((draft) => draft.sortOrder)).toEqual([1, 2]);
  });

  it('never turns an exclusion into a task', () => {
    const drafts = buildChecklistDrafts([
      requirement({ id: 'ex', label: 'Not open to for-profit entities', isExclusion: true }),
    ]);
    expect(drafts).toEqual([]);
  });

  it('does not invent items when the record states nothing', () => {
    expect(buildChecklistDrafts([])).toEqual([]);
  });

  it('classifies question and document kinds', () => {
    expect(isQuestionKind('project_requirement')).toBe(true);
    expect(isQuestionKind('required_document')).toBe(false);
    expect(isDocumentKind('required_document')).toBe(true);
    expect(isDocumentKind('certification')).toBe(true);
    expect(isQuestionKind(null)).toBe(false);
  });

  it('fingerprints are stable across key order but change with content', () => {
    const a = fingerprintRequirement({ ...requirement(), structured: { b: 1, a: 2 } });
    const b = fingerprintRequirement({ ...requirement(), structured: { a: 2, b: 1 } });
    const c = fingerprintRequirement({ ...requirement(), label: 'Audited accounts (3 years)' });

    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});

describe('requirement drift', () => {
  it('reports a requirement the record no longer states', () => {
    const drift = detectRequirementDrift([item()], []);
    expect(drift).toEqual([{ itemId: 'item-1', state: 'removed', currentLabel: null }]);
  });

  it('reports a requirement the record has reworded, and keeps the stored item', () => {
    const drift = detectRequirementDrift(
      [item()],
      [requirement({ label: 'Audited accounts, 3 years' })],
    );
    expect(drift).toHaveLength(1);
    expect(drift[0]).toMatchObject({ state: 'changed', currentLabel: 'Audited accounts, 3 years' });
  });

  it('stays quiet when nothing changed', () => {
    expect(detectRequirementDrift([item()], [requirement()])).toEqual([]);
  });

  it('ignores applicant-created tasks', () => {
    const drift = detectRequirementDrift(
      [item({ source: 'applicant_task', requirementId: null })],
      [],
    );
    expect(drift).toEqual([]);
  });

  it('lists requirements added after the application started', () => {
    const missing = missingRequirements(
      [item()],
      [requirement(), requirement({ id: 'req-2', label: 'Tax clearance', sortOrder: 2 })],
    );
    expect(missing.map((entry) => entry.label)).toEqual(['Tax clearance']);
  });

  it('does not report an exclusion as missing', () => {
    const missing = missingRequirements(
      [],
      [requirement({ id: 'ex', label: 'Not for NGOs', isExclusion: true })],
    );
    expect(missing).toEqual([]);
  });
});

describe('checklist progress', () => {
  it('counts done items and mandatory gaps', () => {
    const progress = computeProgress([
      item({ id: 'a', isDone: true }),
      item({ id: 'b', isDone: false }),
      item({ id: 'c', isMandatory: false, isDone: false }),
    ]);

    expect(progress).toEqual({
      total: 3,
      done: 1,
      outstanding: 2,
      mandatoryTotal: 2,
      mandatoryDone: 1,
      mandatoryOutstanding: 1,
      percent: 33,
    });
  });

  it('reports an empty checklist as zero percent, never as complete', () => {
    expect(computeProgress([]).percent).toBe(0);
  });
});
