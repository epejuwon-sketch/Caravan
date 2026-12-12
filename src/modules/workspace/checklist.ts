/**
 * Checklist construction and progress.
 *
 * Every item records where it came from. A provider requirement, an applicant
 * task and a CARAVAN suggestion are never merged into one undifferentiated list,
 * because only the first is a rule the applicant must actually satisfy.
 */
import type { ChecklistSource, EligibilityKind } from '@/server/db/schema/enums';

export type ChecklistRequirement = {
  id: string;
  kind: EligibilityKind;
  label: string;
  description: string | null;
  isMandatory: boolean;
  isExclusion: boolean;
  structured: unknown;
  sortOrder: number;
};

export type ChecklistItemDraft = {
  source: ChecklistSource;
  requirementId: string | null;
  kind: EligibilityKind | null;
  sourceFingerprint: string | null;
  title: string;
  detail: string | null;
  isMandatory: boolean;
  sortOrder: number;
};

export type ChecklistItemLike = {
  id: string;
  source: ChecklistSource;
  requirementId: string | null;
  sourceFingerprint: string | null;
  title: string;
  isMandatory: boolean;
  isDone: boolean;
};

/** Stable representation of a requirement, so drift can be detected later. */
export function fingerprintRequirement(requirement: {
  kind: string;
  label: string;
  description: string | null;
  isMandatory: boolean;
  structured: unknown;
}): string {
  return JSON.stringify([
    requirement.kind,
    requirement.label.trim(),
    requirement.description?.trim() ?? null,
    requirement.isMandatory,
    canonicalise(requirement.structured),
  ]);
}

function canonicalise(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalise);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, entry]) => [key, canonicalise(entry)]),
    );
  }
  return value ?? null;
}

/** Kinds that ask the applicant to answer something, rather than to attach a file. */
export function isQuestionKind(kind: EligibilityKind | null): boolean {
  return kind === 'project_requirement' || kind === 'other';
}

export function isDocumentKind(kind: EligibilityKind | null): boolean {
  return kind === 'required_document' || kind === 'certification';
}

/**
 * Turns published requirements into checklist drafts.
 *
 * Exclusions are skipped: they describe who must not apply, so presenting one as
 * a task to complete would be wrong. Nothing is invented for requirements the
 * record does not state.
 */
export function buildChecklistDrafts(
  requirements: readonly ChecklistRequirement[],
): ChecklistItemDraft[] {
  return requirements
    .filter((requirement) => !requirement.isExclusion)
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label))
    .map((requirement, index) => ({
      source: 'opportunity_requirement' as const,
      requirementId: requirement.id,
      kind: requirement.kind,
      sourceFingerprint: fingerprintRequirement(requirement),
      title: requirement.label,
      detail: requirement.description,
      isMandatory: requirement.isMandatory,
      sortOrder: index + 1,
    }));
}

export type RequirementDrift = {
  itemId: string;
  state: 'changed' | 'removed';
  currentLabel: string | null;
};

/**
 * Compares stored items with the requirements the record states now.
 * A requirement that was edited or withdrawn is reported, never silently updated,
 * so the applicant keeps the work they did against the version they read.
 */
export function detectRequirementDrift(
  items: readonly ChecklistItemLike[],
  current: readonly ChecklistRequirement[],
): RequirementDrift[] {
  const byId = new Map(current.map((requirement) => [requirement.id, requirement]));
  const drift: RequirementDrift[] = [];

  for (const item of items) {
    if (item.source !== 'opportunity_requirement' || !item.requirementId) continue;
    const requirement = byId.get(item.requirementId);
    if (!requirement) {
      drift.push({ itemId: item.id, state: 'removed', currentLabel: null });
      continue;
    }
    if (item.sourceFingerprint && item.sourceFingerprint !== fingerprintRequirement(requirement)) {
      drift.push({ itemId: item.id, state: 'changed', currentLabel: requirement.label });
    }
  }

  return drift;
}

/** Requirements the record states now that the checklist does not cover yet. */
export function missingRequirements(
  items: readonly ChecklistItemLike[],
  current: readonly ChecklistRequirement[],
): ChecklistRequirement[] {
  const covered = new Set(
    items
      .filter((item) => item.source === 'opportunity_requirement' && item.requirementId)
      .map((item) => item.requirementId),
  );
  return current.filter((requirement) => !requirement.isExclusion && !covered.has(requirement.id));
}

export type ChecklistProgress = {
  total: number;
  done: number;
  outstanding: number;
  mandatoryTotal: number;
  mandatoryDone: number;
  mandatoryOutstanding: number;
  percent: number;
};

/** Progress counts real items only; an empty checklist is 0%, never 100%. */
export function computeProgress(items: readonly ChecklistItemLike[]): ChecklistProgress {
  const total = items.length;
  const done = items.filter((item) => item.isDone).length;
  const mandatory = items.filter((item) => item.isMandatory);
  const mandatoryDone = mandatory.filter((item) => item.isDone).length;

  return {
    total,
    done,
    outstanding: total - done,
    mandatoryTotal: mandatory.length,
    mandatoryDone,
    mandatoryOutstanding: mandatory.length - mandatoryDone,
    percent: total === 0 ? 0 : Math.round((done / total) * 100),
  };
}
