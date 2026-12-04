import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { AppError } from "@/lib/errors";
import { REVIEW_DECISION_TARGETS } from "@/modules/applications/lifecycle";
import { listNotesForReview } from "@/modules/applications/notes";
import { getApplicationForReview } from "@/modules/applications/review";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";

import { applicationDecisionAction, applicationNoteAction } from "../../actions";

export const metadata = pageMetadata({
  title: "Application review",
  description: "Review one application.",
  path: "/admin/applications",
  noindex: true,
});

export const dynamic = "force-dynamic";

const DECISIONS = Object.keys(REVIEW_DECISION_TARGETS) as Array<
  keyof typeof REVIEW_DECISION_TARGETS
>;

export default async function AdminApplicationReviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ applicationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await getActor();
  const { applicationId } = await params;
  if (!actor) redirect(`/login?next=/admin/applications/${applicationId}`);

  const db = getDatabase();
  let application;
  let notes;
  try {
    application = await getApplicationForReview(db, actor, applicationId);
    notes = await listNotesForReview(db, actor, applicationId);
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND") notFound();
    if (error instanceof AppError && error.code === "FORBIDDEN") {
      redirect("/admin?error=Application%20review%20requires%20its%20own%20permission.");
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
          eyebrow={`Application · ${application.status.replace(/_/g, " ")}`}
          title={application.opportunity.title}
          lead={`${application.ownerType === "organisation" ? "Organisation" : "Individual"} application. The applicant's record is shown as recorded; nothing is filled in on their behalf.`}
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/admin", label: "Administration" },
            { href: "/admin/applications", label: "Application review" },
            { href: `/admin/applications/${applicationId}`, label: "Review" },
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

      <Section eyebrow="Record" title="Applicant's readiness">
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-lg border border-caravan-line p-4">
            <p className="text-xs tracking-[0.12em] text-caravan-muted uppercase">
              Checklist
            </p>
            <p className="mt-2 text-sm text-caravan-ink">
              {application.checklistSummary.done} done ·{" "}
              {application.checklistSummary.outstanding} outstanding ·{" "}
              {application.checklistSummary.blocked} blocked
            </p>
            <ul className="mt-3 space-y-2 text-sm">
              {application.checklist.map((item) => (
                <li key={item.id} className="text-caravan-muted">
                  <span className="text-caravan-ink">{item.label}:</span> {item.status}
                  {item.detail ? ` — ${item.detail}` : ""}
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-lg border border-caravan-line p-4">
            <p className="text-xs tracking-[0.12em] text-caravan-muted uppercase">
              Eligibility and budget
            </p>
            <p className="mt-2 text-sm text-caravan-muted">
              Eligibility assessment: {application.eligibility?.outcome ?? "not recorded"}
            </p>
            <p className="text-sm text-caravan-muted">
              Readiness assessment: {application.readiness?.outcome ?? "not recorded"}
            </p>
            <p className="mt-3 text-sm text-caravan-muted">
              Required documents: {application.requiredDocuments.length} listed. Document
              upload is not enabled, so no file is available to inspect.
            </p>
            <p className="mt-3 text-sm text-caravan-muted">
              Budget records: {application.budget.lines.length} line item(s).
            </p>
          </div>
        </div>
      </Section>

      <Section eyebrow="Decision" title="Record a reviewer decision">
        <form action={applicationDecisionAction} className="max-w-2xl space-y-4">
          <input type="hidden" name="applicationId" value={applicationId} />
          <label className="block text-sm">
            <span className="text-caravan-muted">Decision</span>
            <select
              className="mt-1 w-full rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-caravan-ink"
              name="decision"
              defaultValue="start_review"
            >
              {DECISIONS.map((decision) => (
                <option key={decision} value={decision}>
                  {decision.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="text-caravan-muted">Reason (recorded)</span>
            <textarea
              className="mt-1 min-h-20 w-full rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-caravan-ink"
              name="reason"
              required
              maxLength={2000}
            />
          </label>
          <p className="text-xs text-caravan-muted">
            Allowed transitions come from the lifecycle rules. A decision that the current
            status does not allow is rejected by the server.
          </p>
          <button
            type="submit"
            className="rounded-full bg-caravan-gold px-5 py-2 text-sm font-semibold text-caravan-black"
          >
            Record decision
          </button>
        </form>
      </Section>

      <Section eyebrow="Internal" title="Internal notes">
        {notes.length === 0 ? (
          <p className="text-sm text-caravan-muted">No internal notes yet.</p>
        ) : (
          <ul className="space-y-3">
            {notes.map((note) => (
              <li key={note.id} className="rounded-lg border border-caravan-line p-4">
                <p className="text-sm text-caravan-ink">{note.body}</p>
                <p className="mt-1 text-xs text-caravan-muted">
                  {new Date(note.createdAt).toLocaleString("en-GB")} · {note.visibility}
                </p>
              </li>
            ))}
          </ul>
        )}
        <form action={applicationNoteAction} className="mt-4 max-w-2xl space-y-3">
          <input type="hidden" name="applicationId" value={applicationId} />
          <label className="block text-sm">
            <span className="text-caravan-muted">Add an internal note</span>
            <textarea
              className="mt-1 min-h-20 w-full rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-caravan-ink"
              name="body"
              required
              maxLength={10000}
            />
          </label>
          <button type="submit" className="text-sm text-caravan-gold">
            Save internal note
          </button>
        </form>
        <p className="mt-4 text-xs text-caravan-muted">
          Internal notes are never returned to the applicant.{" "}
          <Link className="text-caravan-gold" href="/admin/applications">
            Back to the queue
          </Link>
        </p>
      </Section>
    </>
  );
}
