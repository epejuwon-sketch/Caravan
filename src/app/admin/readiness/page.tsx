import { redirect } from "next/navigation";

import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { AppError } from "@/lib/errors";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";
import { listReadinessClaimsForReview } from "@/modules/readiness/review";

import { readinessDecisionAction } from "../actions";

export const metadata = pageMetadata({
  title: "Readiness claims",
  description: "Review applicant readiness claims.",
  path: "/admin/readiness",
  noindex: true,
});

export const dynamic = "force-dynamic";

export default async function AdminReadinessPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await getActor();
  if (!actor) redirect("/login?next=/admin/readiness");

  let claims;
  try {
    claims = await listReadinessClaimsForReview(getDatabase(), actor, {
      pendingOnly: true,
    });
  } catch (error) {
    if (error instanceof AppError && error.code === "FORBIDDEN") {
      redirect("/admin?error=Readiness%20review%20requires%20its%20own%20permission.");
    }
    throw error;
  }

  const query = await searchParams;
  const notice = typeof query.notice === "string" ? query.notice : undefined;
  const error = typeof query.error === "string" ? query.error : undefined;

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Administration"
          title="Readiness claims"
          lead="A claim is what an applicant said. Approving it records a reviewer decision; it does not verify the underlying document, because document upload is not enabled in this build."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/admin", label: "Administration" },
            { href: "/admin/readiness", label: "Readiness claims" },
          ]}
        />
      </div>

      {notice ? (
        <p className="mx-auto mt-6 w-full max-w-6xl px-6 text-sm text-caravan-ink">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p className="mx-auto mt-6 w-full max-w-6xl px-6 text-sm text-caravan-gold">
          {error}
        </p>
      ) : null}

      <Section eyebrow="Queue" title={`${claims.length} claim(s) awaiting a decision`}>
        {claims.length === 0 ? (
          <EmptyState
            title="No claims waiting"
            description="Applicant claims appear here once they are recorded."
          />
        ) : (
          <ul className="space-y-4">
            {claims.map((claim) => (
              <li
                key={claim.claimId}
                className="rounded-lg border border-caravan-line p-5"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm text-caravan-ink">{claim.requirementCode}</p>
                  <p className="text-xs text-caravan-muted">
                    claimed {new Date(claim.claimedAt).toLocaleDateString("en-GB")}
                  </p>
                </div>
                <p className="mt-1 text-xs text-caravan-muted">
                  {claim.organisation
                    ? `Organisation: ${claim.organisation.name}`
                    : `Individual: ${claim.applicant.displayName ?? claim.applicant.email ?? "unknown"}`}
                  {claim.applicant.email ? ` · ${claim.applicant.email}` : ""}
                </p>
                {claim.claimNote ? (
                  <p className="mt-3 border-l-2 border-caravan-gold-dim pl-3 text-sm text-caravan-muted">
                    {claim.claimNote}
                  </p>
                ) : (
                  <p className="mt-3 text-sm text-caravan-muted">
                    The applicant recorded this claim without a note.
                  </p>
                )}
                <form
                  action={readinessDecisionAction}
                  className="mt-4 flex flex-wrap items-end gap-3"
                >
                  <input type="hidden" name="claimId" value={claim.claimId} />
                  <label className="text-xs">
                    <span className="text-caravan-muted">Decision</span>
                    <select
                      className="mt-1 block rounded-md border border-caravan-line bg-caravan-black px-2 py-1 text-caravan-ink"
                      name="decision"
                      defaultValue="approved"
                    >
                      <option value="approved">Approve</option>
                      <option value="rejected">Reject</option>
                      <option value="clarification_requested">
                        Request clarification
                      </option>
                    </select>
                  </label>
                  <label className="min-w-64 flex-1 text-xs">
                    <span className="text-caravan-muted">Reason (required)</span>
                    <input
                      className="mt-1 w-full rounded-md border border-caravan-line bg-caravan-black px-2 py-1 text-caravan-ink"
                      name="note"
                      minLength={10}
                      maxLength={2000}
                      required
                    />
                  </label>
                  <button
                    type="submit"
                    className="rounded-full bg-caravan-gold px-3 py-1 text-xs font-semibold text-caravan-black"
                  >
                    Record decision
                  </button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
