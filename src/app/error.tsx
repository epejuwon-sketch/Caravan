"use client";

import { useEffect } from "react";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Route error", error.digest ?? "no-digest");
  }, [error]);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col items-start px-6 py-24">
      <h1 className="text-3xl font-semibold tracking-tight">
        This page could not be loaded
      </h1>
      <p className="mt-4 text-sm leading-relaxed text-caravan-muted">
        The request failed and the details were logged. Nothing was changed.
      </p>
      {error.digest ? (
        <p className="mt-2 font-mono text-xs text-caravan-muted">
          Reference: {error.digest}
        </p>
      ) : null}
      <button
        type="button"
        onClick={reset}
        className="mt-8 rounded-full bg-caravan-gold px-5 py-2.5 text-sm font-semibold text-caravan-black"
      >
        Try again
      </button>
    </div>
  );
}
