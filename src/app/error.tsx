'use client';

import { useEffect } from 'react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Only the digest is reported; error details may contain sensitive context.
    console.error('[caravan] page error', { digest: error.digest });
  }, [error.digest]);

  return (
    <div className="container-page py-24">
      <div className="mx-auto max-w-xl rounded-sm border border-line bg-ink-900 p-8 text-center">
        <p className="mb-3 eyebrow">Something went wrong</p>
        <h1 className="font-display text-3xl text-cream">This page could not be displayed</h1>
        <p className="mt-3 text-sm leading-relaxed text-muted">
          The problem has been logged. No unverified or partial data is shown.
          {error.digest ? (
            <span className="mt-2 block text-xs text-muted">Reference: {error.digest}</span>
          ) : null}
        </p>
        <button
          type="button"
          onClick={reset}
          className="mt-6 inline-flex items-center justify-center rounded-sm border border-gold-500 bg-gold-500 px-5 py-3 text-sm font-semibold text-ink-950 transition-colors hover:border-gold-400 hover:bg-gold-400"
        >
          Try again
        </button>
      </div>
    </div>
  );
}
