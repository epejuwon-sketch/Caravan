"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { sendJson } from "@/lib/auth-client";

/**
 * Starts an application record. The record is the applicant's own workspace:
 * no submission happens here, and no funder is contacted.
 */
export function StartApplicationButton({
  opportunityId,
  opportunitySlug,
  organisationId,
  signedIn,
  closed,
}: {
  readonly opportunityId: string;
  readonly opportunitySlug: string;
  readonly organisationId?: string | undefined;
  readonly signedIn: boolean;
  readonly closed: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!signedIn) {
    return (
      <a
        href={`/login?next=/opportunities/${opportunitySlug}`}
        className="inline-flex items-center rounded-md border border-caravan-gold px-3 py-1.5 text-xs font-medium text-caravan-gold-bright"
      >
        Sign in to start an application
      </a>
    );
  }

  if (closed) {
    return (
      <span className="text-xs text-caravan-muted">
        Applications are closed for this opportunity.
      </span>
    );
  }

  return (
    <span className="inline-flex flex-col gap-1">
      <button
        type="button"
        disabled={busy}
        className="inline-flex items-center rounded-md border border-caravan-gold px-3 py-1.5 text-xs font-medium text-caravan-gold-bright disabled:opacity-50"
        onClick={async () => {
          setBusy(true);
          setError(null);
          const result = await sendJson<{ application: { id: string } }>(
            "/api/v1/applications",
            { opportunityId, ...(organisationId ? { organisationId } : {}) },
          );
          setBusy(false);
          if (!result.ok) {
            const existing = result.error.details?.applicationId;
            if (typeof existing === "string") {
              router.push(`/applications/${existing}`);
              return;
            }
            setError(result.error.message);
            return;
          }
          router.push(`/applications/${result.data.application.id}`);
        }}
      >
        {busy ? "Starting…" : "Start an application"}
      </button>
      {error ? (
        <span role="alert" className="text-xs text-caravan-danger">
          {error}
        </span>
      ) : null}
    </span>
  );
}
