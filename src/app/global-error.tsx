"use client";

import { useEffect } from "react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Client-side reporting only; no stack trace is shown to the user.
    console.error("Unhandled application error", error.digest ?? "no-digest");
  }, [error]);

  return (
    <html lang="en">
      <body className="flex min-h-dvh flex-col items-center justify-center bg-caravan-black px-6 text-caravan-ink">
        <h1 className="text-2xl font-semibold">Something went wrong</h1>
        <p className="mt-3 max-w-md text-center text-sm text-caravan-muted">
          The application could not complete this request. The failure has been logged
          with a reference so it can be investigated.
        </p>
        {error.digest ? (
          <p className="mt-2 font-mono text-xs text-caravan-muted">
            Reference: {error.digest}
          </p>
        ) : null}
        <button
          type="button"
          onClick={reset}
          className="mt-6 rounded-full bg-caravan-gold px-5 py-2.5 text-sm font-semibold text-caravan-black"
        >
          Try again
        </button>
      </body>
    </html>
  );
}
