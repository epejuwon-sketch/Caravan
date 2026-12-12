'use client';

import { useActionState, useState } from 'react';
import { saveEligibilityAction } from '@/app/actions/opportunity-actions';
import { HiddenInput } from '@/components/ui/field';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';
import { ELIGIBILITY_KIND_LABELS } from '@/modules/opportunities/labels';
import type { EligibilityKind } from '@/server/db/schema/enums';

const IDLE: ActionResult = { status: 'idle' };

export type EligibilityRow = {
  kind: EligibilityKind;
  label: string;
  description: string;
  isMandatory: boolean;
  isExclusion: boolean;
  structured: string;
};

const KIND_OPTIONS = Object.entries(ELIGIBILITY_KIND_LABELS) as [EligibilityKind, string][];

const EMPTY_ROW: EligibilityRow = {
  kind: 'geography',
  label: '',
  description: '',
  isMandatory: true,
  isExclusion: false,
  structured: '',
};

function toPayload(rows: EligibilityRow[]) {
  return rows
    .filter((row) => row.label.trim().length > 0)
    .map((row, index) => {
      let structured: Record<string, unknown> | undefined;
      if (row.structured.trim() !== '') {
        try {
          structured = JSON.parse(row.structured) as Record<string, unknown>;
        } catch {
          structured = { invalidJson: row.structured };
        }
      }
      return {
        kind: row.kind,
        label: row.label,
        description: row.description || undefined,
        isMandatory: row.isExclusion ? false : row.isMandatory,
        isExclusion: row.isExclusion,
        structured,
        sortOrder: index,
      };
    });
}

export function EligibilityEditor({
  csrfToken,
  opportunityId,
  initialRows,
  disabled,
  action,
  hiddenFields,
}: {
  csrfToken: string;
  opportunityId: string;
  initialRows: EligibilityRow[];
  disabled: boolean;
  /** Provider pages pass the provider-scoped action; admin pages use the default. */
  action?: (state: ActionResult, formData: FormData) => Promise<ActionResult>;
  hiddenFields?: Record<string, string>;
}) {
  const [rows, setRows] = useState<EligibilityRow[]>(initialRows.length > 0 ? initialRows : []);
  const [state, formAction] = useActionState(action ?? saveEligibilityAction, IDLE);

  function update(index: number, patch: Partial<EligibilityRow>) {
    setRows((current) =>
      current.map((row, position) => (position === index ? { ...row, ...patch } : row)),
    );
  }

  if (disabled) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-muted">
          Eligibility can only be edited while the opportunity is a draft, rejected, in review or
          published.
        </p>
        <ul className="space-y-2 text-sm text-cream">
          {initialRows.map((row, index) => (
            <li key={`${row.label}-${index}`} className="rounded-sm border border-line p-3">
              <span className="text-xs tracking-wide text-gold-300 uppercase">{row.kind}</span>
              <p>{row.label}</p>
              {row.description ? <p className="text-xs text-muted">{row.description}</p> : null}
            </li>
          ))}
          {initialRows.length === 0 ? (
            <li className="text-muted">No requirements recorded.</li>
          ) : null}
        </ul>
      </div>
    );
  }

  return (
    <form action={formAction} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="opportunityId" value={opportunityId} />
      {hiddenFields
        ? Object.entries(hiddenFields).map(([name, value]) => (
            <HiddenInput key={name} name={name} value={value} />
          ))
        : null}
      <HiddenInput name="requirements" value={JSON.stringify(toPayload(rows))} />
      <FormStatus state={state} />

      <ol className="space-y-4">
        {rows.map((row, index) => (
          <li key={index} className="rounded-sm border border-line bg-ink-950/40 p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs font-semibold tracking-wide text-gold-300 uppercase">
                Requirement {index + 1}
              </p>
              <button
                type="button"
                onClick={() => setRows((current) => current.filter((_, i) => i !== index))}
                className="text-xs text-red-300 underline-offset-4 hover:underline"
              >
                Remove
              </button>
            </div>

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="space-y-1.5 text-xs font-semibold text-muted-strong">
                Type
                <select
                  value={row.kind}
                  onChange={(event) =>
                    update(index, { kind: event.target.value as EligibilityKind })
                  }
                  className="w-full rounded-sm border border-line bg-ink-900 px-3 py-2 text-sm text-cream focus:border-gold-500 focus:outline-none"
                >
                  {KIND_OPTIONS.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1.5 text-xs font-semibold text-muted-strong">
                Requirement
                <input
                  value={row.label}
                  onChange={(event) => update(index, { label: event.target.value })}
                  maxLength={200}
                  className="w-full rounded-sm border border-line bg-ink-900 px-3 py-2 text-sm text-cream focus:border-gold-500 focus:outline-none"
                  placeholder="e.g. Registered in Nigeria for at least two years"
                />
              </label>
            </div>

            <label className="mt-3 block space-y-1.5 text-xs font-semibold text-muted-strong">
              Explanation
              <textarea
                value={row.description}
                onChange={(event) => update(index, { description: event.target.value })}
                rows={2}
                maxLength={2_000}
                className="w-full rounded-sm border border-line bg-ink-900 px-3 py-2 text-sm text-cream focus:border-gold-500 focus:outline-none"
                placeholder="Plain-language explanation shown to applicants."
              />
            </label>

            <label className="mt-3 block space-y-1.5 text-xs font-semibold text-muted-strong">
              Structured value (optional JSON)
              <input
                value={row.structured}
                onChange={(event) => update(index, { structured: event.target.value })}
                className="w-full rounded-sm border border-line bg-ink-900 px-3 py-2 font-mono text-xs text-cream focus:border-gold-500 focus:outline-none"
                placeholder='{"countryCodes":["NG"]}'
              />
            </label>

            <div className="mt-3 flex flex-wrap gap-4">
              <label className="flex items-center gap-2 text-sm text-cream">
                <input
                  type="checkbox"
                  checked={row.isMandatory && !row.isExclusion}
                  disabled={row.isExclusion}
                  onChange={(event) => update(index, { isMandatory: event.target.checked })}
                  className="h-4 w-4 rounded-sm border border-line bg-ink-900 accent-gold-500"
                />
                Required
              </label>
              <label className="flex items-center gap-2 text-sm text-cream">
                <input
                  type="checkbox"
                  checked={row.isExclusion}
                  onChange={(event) =>
                    update(index, {
                      isExclusion: event.target.checked,
                      isMandatory: event.target.checked ? false : row.isMandatory,
                    })
                  }
                  className="h-4 w-4 rounded-sm border border-line bg-ink-900 accent-gold-500"
                />
                Exclusion rule
              </label>
            </div>
          </li>
        ))}
      </ol>

      {rows.length === 0 ? (
        <p className="text-sm text-muted">
          No requirements yet. Missing information is never treated as proof of eligibility.
        </p>
      ) : null}

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => setRows((current) => [...current, { ...EMPTY_ROW }])}
          className="rounded-sm border border-line-strong px-4 py-2.5 text-sm font-semibold text-cream transition-colors hover:border-gold-500"
        >
          Add requirement
        </button>
        <SubmitButton variant="secondary" pendingLabel="Saving…">
          Save requirements
        </SubmitButton>
      </div>
    </form>
  );
}
