import type { ActionResult } from '@/modules/identity/current-user';

/** Renders the outcome of a server action. Empty state renders nothing. */
export function FormStatus({ state }: { state: ActionResult }) {
  if (state.status === 'idle') return null;

  if (state.status === 'success') {
    return (
      <div
        role="status"
        className="rounded-sm border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200"
      >
        <p>{state.message}</p>
        {state.notice ? <p className="mt-1 text-xs text-emerald-200/80">{state.notice}</p> : null}
      </div>
    );
  }

  return (
    <div
      role="alert"
      className="rounded-sm border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200"
    >
      <p>{state.message}</p>
      {state.details?.length ? (
        <ul className="mt-2 list-disc space-y-1 pl-5 text-xs">
          {state.details.map((detail) => (
            <li key={detail}>{detail}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
