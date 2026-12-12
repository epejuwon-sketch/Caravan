'use client';

import { useActionState } from 'react';
import { sendAurielaMessageAction } from '@/app/actions/auriela-actions';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';

const IDLE: ActionResult = { status: 'idle' };

export function AurielaComposer({
  csrfToken,
  conversationId,
  organisationId,
  disabled,
  disabledReason,
  suggestions,
}: {
  csrfToken: string;
  conversationId?: string;
  organisationId?: string | null;
  disabled?: boolean;
  disabledReason?: string;
  suggestions?: string[];
}) {
  const [state, formAction] = useActionState(sendAurielaMessageAction, IDLE);

  return (
    <form action={formAction} className="space-y-3" aria-label="Ask AURIELA">
      <input type="hidden" name="csrfToken" value={csrfToken} />
      {conversationId ? <input type="hidden" name="conversationId" value={conversationId} /> : null}
      {organisationId ? <input type="hidden" name="organisationId" value={organisationId} /> : null}

      <div className="space-y-1.5">
        <label
          htmlFor="question"
          className="block text-xs font-semibold tracking-wide text-muted-strong"
        >
          Your question
        </label>
        <textarea
          id="question"
          name="question"
          rows={3}
          maxLength={2000}
          required
          disabled={disabled}
          placeholder="For example: which grants are open to NGOs in Nigeria?"
          className="w-full rounded-sm border border-line bg-ink-900 px-3 py-2.5 text-sm text-cream placeholder:text-muted/70 focus:border-gold-500 focus:outline-none disabled:opacity-60"
          aria-describedby="question-hint"
        />
        <p id="question-hint" className="text-xs text-muted">
          AURIELA answers from CARAVAN&apos;s verified records and cites each one. It cannot submit
          applications or guarantee funding.
        </p>
      </div>

      <FormStatus state={state} />

      {disabled ? (
        <p className="text-xs text-amber-200">{disabledReason}</p>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <SubmitButton pendingLabel="Asking AURIELA…">Ask AURIELA</SubmitButton>
          <span className="text-xs text-muted">Answers are stored in this conversation only.</span>
        </div>
      )}

      {!disabled && suggestions?.length ? (
        <div className="pt-1">
          <p className="mb-2 text-xs text-muted">Try one of these:</p>
          <ul className="flex flex-wrap gap-2">
            {suggestions.map((suggestion) => (
              <li key={suggestion}>
                <button
                  type="submit"
                  name="question"
                  value={suggestion}
                  className="rounded-sm border border-line px-2.5 py-1 text-xs text-muted-strong transition-colors hover:border-gold-600 hover:text-gold-200"
                >
                  {suggestion}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </form>
  );
}
