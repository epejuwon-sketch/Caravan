'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useActionState, useEffect, useId, useRef, useState } from 'react';
import { askAurielaInlineAction, type AurielaInlineState } from '@/app/actions/auriela-actions';
import { SubmitButton } from '@/components/ui/submit-button';
import type { AurielaAvailability } from '@/modules/auriela/contract';
import { AnswerBlocks } from './answer-blocks';

const IDLE: AurielaInlineState = { status: 'idle' };

/** Pages where the assistant is already the whole screen, or where it would be noise. */
const HIDDEN_PREFIXES = [
  '/auriela',
  '/sign-in',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/verify-email',
];

const EXAMPLE_QUESTIONS = [
  'Which grants are open to NGOs in Nigeria?',
  'Show research funding for universities with a deadline this quarter.',
  'What do I need to apply for an SME loan?',
];

const UNAVAILABLE_COPY: Record<
  Exclude<AurielaAvailability, { available: true }>['reason'],
  string
> = {
  provider_not_configured: 'No AI provider is configured in this environment.',
  provider_unsupported: 'The configured AI provider is not supported by this build.',
  credential_missing: 'The configured AI provider has no credential available.',
};

type Turn = {
  id: string;
  question: string;
  answer: AurielaInlineState['answer'];
};

export function FloatingAssistant({
  signedIn,
  csrfToken,
  availability,
}: {
  signedIn: boolean;
  csrfToken: string;
  availability: AurielaAvailability;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  // The transcript is appended as each answer arrives, inside the action rather
  // than an effect, so a redraw can never duplicate a turn.
  const [state, formAction] = useActionState(
    async (previous: AurielaInlineState, formData: FormData) => {
      const result = await askAurielaInlineAction(previous, formData);
      if (result.status === 'answered' && result.answer) {
        const answer = result.answer;
        setConversationId(result.conversationId ?? null);
        setTurns((current) => [
          ...current,
          {
            id: `${result.conversationId ?? 'turn'}-${current.length}`,
            question: result.question ?? '',
            answer,
          },
        ]);
      }
      return result;
    },
    IDLE,
  );
  const launcherRef = useRef<HTMLButtonElement>(null);
  const questionRef = useRef<HTMLTextAreaElement>(null);
  const openedRef = useRef(false);
  const panelId = useId();
  const titleId = useId();
  const questionId = useId();

  useEffect(() => {
    if (!open) {
      // The launcher only exists while the panel is closed, so focus has to wait
      // for the re-render that mounts it.
      if (openedRef.current) {
        openedRef.current = false;
        launcherRef.current?.focus();
      }
      return;
    }

    openedRef.current = true;
    questionRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);

  if (HIDDEN_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
    return null;
  }

  const close = () => setOpen(false);

  return (
    <>
      {!open ? (
        <button
          ref={launcherRef}
          type="button"
          onClick={() => setOpen(true)}
          aria-expanded={false}
          aria-controls={panelId}
          className="hover:text-gold-100 fixed right-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-50 inline-flex items-center gap-2 rounded-sm border border-gold-600 bg-ink-950/95 px-4 py-3 text-sm font-semibold text-gold-200 shadow-lg transition-colors hover:border-gold-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-400 sm:right-6 sm:bottom-6"
        >
          <span aria-hidden="true" className="size-2 rotate-45 bg-gold-500" />
          Ask AURIELA
        </button>
      ) : null}

      <div
        id={panelId}
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        hidden={!open}
        className="fixed inset-x-0 bottom-0 z-50 flex max-h-[85vh] flex-col border-t border-gold-600/60 bg-ink-950 pb-[env(safe-area-inset-bottom)] shadow-2xl sm:inset-x-auto sm:right-6 sm:bottom-6 sm:max-h-[70vh] sm:w-[26rem] sm:rounded-sm sm:border"
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
          <div>
            <h2 id={titleId} className="font-display text-base text-cream">
              AURIELA
            </h2>
            <p className="text-[0.6875rem] text-muted">
              Funding intelligence · answers cite verified records
            </p>
          </div>
          <button
            type="button"
            onClick={close}
            className="rounded-sm border border-line px-2 py-1 text-xs text-muted-strong transition-colors hover:border-gold-500 hover:text-gold-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-400"
          >
            Close
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {!signedIn ? (
            <div className="space-y-3">
              <p className="text-sm text-cream">Sign in to ask AURIELA.</p>
              <p className="text-xs text-muted">
                Searching the verified catalogue is free and needs no account. AURIELA is included
                in every plan, starting with the free one.
              </p>
              <div className="flex flex-wrap gap-2">
                <Link
                  href="/sign-in"
                  className="rounded-sm bg-gold-500 px-3 py-2 text-xs font-semibold text-ink-950 hover:bg-gold-400"
                >
                  Sign in
                </Link>
                <Link
                  href="/opportunities"
                  className="rounded-sm border border-line-strong px-3 py-2 text-xs font-semibold text-cream hover:border-gold-500"
                >
                  Search opportunities
                </Link>
              </div>
            </div>
          ) : null}

          {signedIn && !availability.available ? (
            <div className="space-y-2 rounded-sm border border-amber-700/50 bg-amber-500/5 px-3 py-2.5">
              <p className="text-xs font-semibold text-cream">
                Catalogue search only — no AI explanation
              </p>
              <p className="text-xs text-muted">{UNAVAILABLE_COPY[availability.reason]}</p>
              <p className="text-xs text-muted">
                Nothing is simulated. A question still searches the published catalogue and returns
                real records, and the answer says that no AI explanation was generated.
              </p>
              <Link href="/opportunities" className="text-xs font-semibold text-gold-300">
                Browse the catalogue instead →
              </Link>
            </div>
          ) : null}

          {signedIn && turns.length === 0 && state.status !== 'error' ? (
            <div className="space-y-3">
              <p className="text-sm leading-relaxed text-cream">
                Ask about funding in the CARAVAN catalogue. Answers quote the verified record and
                link to it. AURIELA cannot guarantee funding or submit an application.
              </p>
              <div>
                <p className="text-xs font-semibold tracking-wide text-muted-strong uppercase">
                  Try asking
                </p>
                <ul className="mt-2 space-y-1.5">
                  {EXAMPLE_QUESTIONS.map((question) => (
                    <li key={question}>
                      <button
                        type="button"
                        onClick={() => {
                          if (!questionRef.current) return;
                          questionRef.current.value = question;
                          questionRef.current.focus();
                        }}
                        className="w-full rounded-sm border border-line px-2.5 py-2 text-left text-xs text-muted-strong transition-colors hover:border-gold-600 hover:text-cream"
                      >
                        {question}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ) : null}

          {turns.map((turn) => (
            <div key={turn.id} className="space-y-2">
              <div className="rounded-sm border border-line bg-ink-900 px-3 py-2">
                <p className="text-[0.6875rem] font-semibold tracking-wide text-gold-300 uppercase">
                  You
                </p>
                <p className="text-sm whitespace-pre-line text-cream">{turn.question}</p>
              </div>
              {turn.answer ? (
                <AnswerBlocks answer={turn.answer} />
              ) : (
                <p className="text-sm text-muted">This answer could not be displayed.</p>
              )}
            </div>
          ))}

          {state.status === 'error' ? (
            <div
              role="alert"
              className="space-y-2 rounded-sm border border-red-500/50 bg-red-500/5 px-3 py-2.5"
            >
              <p className="text-sm text-cream">{state.message}</p>
              {state.details?.map((detail) => (
                <p key={detail} className="text-xs text-muted">
                  {detail}
                </p>
              ))}
              {state.usage && state.usage.limit !== null ? (
                <p className="text-xs text-muted">
                  {state.usage.used} of {state.usage.limit} turns used this period.
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2 pt-1">
                {state.upgradeTo ? (
                  <Link
                    href="/billing/plans"
                    className="rounded-sm bg-gold-500 px-3 py-1.5 text-xs font-semibold text-ink-950 hover:bg-gold-400"
                  >
                    Compare plans
                  </Link>
                ) : null}
                <Link
                  href="/opportunities"
                  className="rounded-sm border border-line-strong px-3 py-1.5 text-xs font-semibold text-cream hover:border-gold-500"
                >
                  Search the catalogue
                </Link>
              </div>
            </div>
          ) : null}
        </div>

        {signedIn ? (
          <form
            action={formAction}
            aria-label="Ask AURIELA"
            className="space-y-2 border-t border-line px-4 py-3"
          >
            <input type="hidden" name="csrfToken" value={csrfToken} />
            {conversationId ? (
              <input type="hidden" name="conversationId" value={conversationId} />
            ) : null}
            <label htmlFor={questionId} className="sr-only">
              Your question
            </label>
            <textarea
              ref={questionRef}
              id={questionId}
              name="question"
              rows={2}
              maxLength={2000}
              required
              placeholder="Ask about funding in the catalogue…"
              className="w-full resize-none rounded-sm border border-line bg-ink-900 px-3 py-2 text-sm text-cream placeholder:text-muted/70 focus:border-gold-500 focus:outline-none"
            />
            <div className="flex items-center justify-between gap-3">
              <p className="text-[0.6875rem] text-muted">
                {!availability.available
                  ? 'Searches the published catalogue. No AI explanation is generated.'
                  : state.usage
                    ? state.usage.limit === null
                      ? `${state.usage.used} turns used · no monthly cap`
                      : `${Math.max(state.usage.limit - state.usage.used, 0)} of ${state.usage.limit} turns left`
                    : 'Verified facts only. No funding guarantees.'}
              </p>
              <SubmitButton pendingLabel="Reading catalogue…">Ask</SubmitButton>
            </div>
          </form>
        ) : null}

        <div className="flex items-center justify-between border-t border-line px-4 py-2">
          <Link
            href={conversationId ? `/auriela/${conversationId}` : '/auriela'}
            className="text-[0.6875rem] text-muted hover:text-gold-300"
          >
            {conversationId ? 'Open full conversation' : 'Open AURIELA'}
          </Link>
          <Link href="/opportunities" className="text-[0.6875rem] text-muted hover:text-gold-300">
            Browse catalogue
          </Link>
        </div>
      </div>
    </>
  );
}
