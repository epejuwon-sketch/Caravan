import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { ReviewNotice, daysSince, formatDate } from "@/components/review/notice";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";
import { getReviewerAccess } from "@/modules/review/authorisation";
import { ITEM_CLAIMS, REQUIRED_ITEMS } from "@/modules/review/verification";
import { evaluateFieldCoverage } from "@/modules/review/field-coverage";
import { summariseEvidenceAge } from "@/modules/review/evidence-freshness";
import { getCandidateDetail, getOpportunityDetail } from "@/modules/review/queue";
import type { ReviewerPermission } from "@/modules/database/schema";

import {
  archiveAction,
  assignSelfAction,
  candidateDecisionAction,
  detectConflictsAction,
  evidenceDecisionAction,
  publishAction,
  rejectAction,
  releaseAction,
  resolveConflictAction,
  resolveDuplicateAction,
  resolveTaskAction,
  returnToDraftAction,
  sourceCheckAction,
  verifyAction,
  withdrawAction,
} from "../../actions";

export const metadata = pageMetadata({
  title: "Review record",
  description: "Internal review record.",
  path: "/review",
  noindex: true,
});

export const dynamic = "force-dynamic";

const EVIDENCE_DECISIONS = [
  { value: "accept", label: "Accept" },
  { value: "reject", label: "Reject" },
  { value: "inconclusive", label: "Inconclusive" },
  { value: "request_more", label: "Request more evidence" },
] as const;

const DUPLICATE_DECISIONS = [
  { value: "confirmed_duplicate", label: "Confirmed duplicate" },
  { value: "not_duplicate", label: "Not a duplicate" },
  { value: "related_programme", label: "Related programme" },
  { value: "keep_separate", label: "Keep separate" },
  { value: "request_more", label: "Needs more work" },
] as const;

const CANDIDATE_DECISIONS = [
  { value: "accept", label: "Accept as represented by its draft" },
  { value: "reject", label: "Reject (ignore the candidate)" },
  { value: "request_information", label: "Request more information" },
  { value: "defer", label: "Defer" },
  { value: "inconclusive", label: "Inconclusive" },
] as const;

const CONFLICT_RESOLUTIONS = [
  { value: "accepted_primary", label: "Primary source wins" },
  { value: "accepted_secondary", label: "Secondary source wins" },
  { value: "reviewer_corrected", label: "Corrected by reviewer" },
  { value: "dismissed", label: "Dismiss (not a real conflict)" },
] as const;

function can(
  permissions: readonly ReviewerPermission[],
  permission: ReviewerPermission,
): boolean {
  return permissions.includes(permission);
}

function Field({
  id,
  label,
  children,
}: {
  readonly id: string;
  readonly label: string;
  readonly children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1 text-sm text-caravan-muted">
      <label htmlFor={id}>{label}</label>
      {children}
    </div>
  );
}

const INPUT =
  "rounded-md border border-caravan-line bg-caravan-charcoal px-3 py-2 text-sm text-caravan-ink";
const BUTTON =
  "rounded-full bg-caravan-gold px-4 py-2 text-sm font-semibold text-caravan-black hover:bg-caravan-gold-bright";
const SECONDARY =
  "rounded-md border border-caravan-line px-4 py-2 text-sm font-semibold text-caravan-ink hover:border-caravan-gold/60 hover:text-caravan-gold";

export default async function ReviewDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ subjectType: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { subjectType, id } = await params;
  if (subjectType !== "candidate" && subjectType !== "opportunity") notFound();

  const actor = await getActor();
  if (!actor) redirect(`/login?next=/review/${subjectType}/${id}`);

  const db = getDatabase();
  const access = await getReviewerAccess(db, actor);
  if (!access || access.status !== "active") {
    return (
      <Section eyebrow="Review" title="Reviewer access required">
        <p className="max-w-2xl text-sm leading-relaxed text-caravan-muted">
          Your account has no active reviewer grant.
        </p>
      </Section>
    );
  }

  const params2 = await searchParams;
  const notice = Array.isArray(params2.notice) ? params2.notice[0] : params2.notice;
  const error = Array.isArray(params2.error) ? params2.error[0] : params2.error;
  const permissions = access.permissions;

  if (subjectType === "candidate") {
    const detail = await getCandidateDetail(db, actor, id);
    if (!detail) notFound();
    const { candidate, matches, changes, decisions, tasks, assignment, opportunity } =
      detail;
    const extracted = candidate.extracted as {
      title?: { value?: string | null };
      providerName?: { value?: string | null };
    };

    return (
      <>
        <div className="mx-auto w-full max-w-6xl px-6">
          <PageHeader
            eyebrow="Candidate"
            title={extracted.title?.value ?? candidate.original_url}
            lead={`${candidate.source_name} · ${candidate.extraction_method} · status ${candidate.status}`}
            crumbs={[
              { href: "/", label: "Home" },
              { href: "/review", label: "Review" },
              { href: `/review/candidate/${candidate.id}`, label: "Candidate" },
            ]}
          />
          <ReviewNotice notice={notice} error={error} />
        </div>

        <Section eyebrow="Provenance" title="Where this came from">
          <dl className="grid gap-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-caravan-muted">Original URL</dt>
              <dd className="break-all">
                <a
                  href={candidate.original_url}
                  rel="noreferrer noopener"
                  target="_blank"
                >
                  {candidate.original_url}
                </a>
              </dd>
            </div>
            <div>
              <dt className="text-caravan-muted">Canonical URL</dt>
              <dd className="break-all">{candidate.canonical_url}</dd>
            </div>
            <div>
              <dt className="text-caravan-muted">First seen</dt>
              <dd>{formatDate(candidate.first_seen_at)}</dd>
            </div>
            <div>
              <dt className="text-caravan-muted">Last seen</dt>
              <dd>{formatDate(candidate.last_seen_at)}</dd>
            </div>
            <div>
              <dt className="text-caravan-muted">Source last success</dt>
              <dd>{formatDate(candidate.source_last_success_at)}</dd>
            </div>
            <div>
              <dt className="text-caravan-muted">Content hash</dt>
              <dd className="font-mono text-xs break-all">{candidate.content_sha256}</dd>
            </div>
          </dl>
          {candidate.evidence_excerpt ? (
            <blockquote className="mt-6 border-l-2 border-caravan-gold-dim pl-4 text-sm text-caravan-muted">
              {candidate.evidence_excerpt}
            </blockquote>
          ) : null}
          {opportunity ? (
            <p className="mt-6 text-sm">
              Draft record:{" "}
              <Link href={`/review/opportunity/${opportunity.id}`}>
                {opportunity.title}
              </Link>{" "}
              ({opportunity.status})
            </p>
          ) : (
            <p className="mt-6 text-sm text-caravan-muted">
              This candidate has no draft record yet.
            </p>
          )}
        </Section>

        <Section eyebrow="Assignment" title="Who is looking at this">
          {assignment ? (
            <form action={releaseAction} className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="subjectType" value="candidate" />
              <input type="hidden" name="subjectId" value={candidate.id} />
              <p className="text-sm text-caravan-muted">
                Assigned on {formatDate(assignment.assignedAt)}.
              </p>
              {can(permissions, "review_candidate.assign") ? (
                <>
                  <Field id="release-reason" label="Release reason">
                    <input id="release-reason" name="reason" className={INPUT} required />
                  </Field>
                  <button type="submit" className={SECONDARY}>
                    Release
                  </button>
                </>
              ) : null}
            </form>
          ) : can(permissions, "review_candidate.assign") ? (
            <form action={assignSelfAction}>
              <input type="hidden" name="subjectType" value="candidate" />
              <input type="hidden" name="subjectId" value={candidate.id} />
              <button type="submit" className={BUTTON}>
                Assign to me
              </button>
            </form>
          ) : (
            <p className="text-sm text-caravan-muted">Unassigned.</p>
          )}
        </Section>

        <Section eyebrow="Duplicates" title="Possible matches">
          {matches.length === 0 ? (
            <p className="text-sm text-caravan-muted">No duplicate matches recorded.</p>
          ) : (
            <ul className="space-y-6">
              {matches.map((match) => (
                <li
                  key={match.id}
                  className="rounded-[var(--radius-card)] border border-caravan-line p-5"
                >
                  <p className="text-sm">
                    <span className="font-mono text-caravan-gold">
                      {match.score_basis_points / 1000}
                    </span>{" "}
                    · {match.method} · {match.status}
                  </p>
                  <p className="mt-1 text-sm text-caravan-muted">
                    {match.matched_title ?? "Unknown record"}
                  </p>
                  {match.status === "pending_review" || match.status === "unresolved" ? (
                    can(permissions, "review_duplicate.resolve") ? (
                      <form
                        action={resolveDuplicateAction}
                        className="mt-4 grid gap-3 sm:grid-cols-3"
                      >
                        <input type="hidden" name="subjectType" value="candidate" />
                        <input type="hidden" name="subjectId" value={candidate.id} />
                        <input type="hidden" name="matchId" value={match.id} />
                        <Field id={`dup-decision-${match.id}`} label="Decision">
                          <select
                            id={`dup-decision-${match.id}`}
                            name="decision"
                            className={INPUT}
                            defaultValue="not_duplicate"
                          >
                            {DUPLICATE_DECISIONS.map((entry) => (
                              <option key={entry.value} value={entry.value}>
                                {entry.label}
                              </option>
                            ))}
                          </select>
                        </Field>
                        <Field
                          id={`dup-canonical-${match.id}`}
                          label="Canonical record id (optional)"
                        >
                          <input
                            id={`dup-canonical-${match.id}`}
                            name="canonicalOpportunityId"
                            className={INPUT}
                            placeholder="uuid"
                          />
                        </Field>
                        <Field id={`dup-reason-${match.id}`} label="Reason">
                          <input
                            id={`dup-reason-${match.id}`}
                            name="reason"
                            className={INPUT}
                            required
                          />
                        </Field>
                        <div className="sm:col-span-3">
                          <button type="submit" className={BUTTON}>
                            Record duplicate decision
                          </button>
                        </div>
                      </form>
                    ) : (
                      <p className="mt-3 text-sm text-caravan-muted">
                        You do not have permission to resolve duplicates.
                      </p>
                    )
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section eyebrow="Change history" title="What the source has said">
          {changes.length === 0 ? (
            <p className="text-sm text-caravan-muted">No changes detected yet.</p>
          ) : (
            <ul className="space-y-4">
              {changes.map((change) => (
                <li
                  key={change.id}
                  className="border-b border-caravan-line/60 pb-4 text-sm"
                >
                  <p className="text-caravan-muted">{formatDate(change.detectedAt)}</p>
                  <p>{change.changedFields.join(", ")}</p>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section eyebrow="Decision" title="Record a candidate decision">
          {can(permissions, "review_candidate.edit") ? (
            <form action={candidateDecisionAction} className="grid max-w-2xl gap-3">
              <input type="hidden" name="candidateId" value={candidate.id} />
              <Field id="candidate-decision" label="Decision">
                <select id="candidate-decision" name="decision" className={INPUT}>
                  {CANDIDATE_DECISIONS.map((entry) => (
                    <option key={entry.value} value={entry.value}>
                      {entry.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="candidate-reason" label="Reason (recorded permanently)">
                <textarea
                  id="candidate-reason"
                  name="reason"
                  className={INPUT}
                  rows={3}
                  required
                />
              </Field>
              <button type="submit" className={BUTTON}>
                Record decision
              </button>
            </form>
          ) : (
            <p className="text-sm text-caravan-muted">
              You do not have permission to decide on candidates.
            </p>
          )}
        </Section>

        <Section eyebrow="History" title="Previous decisions">
          {decisions.length === 0 ? (
            <p className="text-sm text-caravan-muted">No decisions recorded.</p>
          ) : (
            <ul className="space-y-3 text-sm">
              {decisions.map((decision) => (
                <li key={decision.id} className="border-b border-caravan-line/60 pb-3">
                  <p>
                    <strong>{decision.decision}</strong> ·{" "}
                    {formatDate(decision.createdAt)} · {decision.previousState ?? "—"} →{" "}
                    {decision.newState ?? "—"}
                  </p>
                  <p className="text-caravan-muted">{decision.reason}</p>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section eyebrow="Tasks" title="Open work">
          {tasks.length === 0 ? (
            <p className="text-sm text-caravan-muted">No open tasks.</p>
          ) : (
            <ul className="space-y-4">
              {tasks.map((task) => (
                <li
                  key={task.id}
                  className="rounded-[var(--radius-card)] border border-caravan-line p-5"
                >
                  <p className="text-sm font-semibold">
                    {task.taskType} · priority {task.priority} · {task.status}
                  </p>
                  <p className="mt-1 text-sm text-caravan-muted">{task.reason}</p>
                  {task.status !== "resolved" && task.status !== "dismissed" ? (
                    <form
                      action={resolveTaskAction}
                      className="mt-3 flex flex-wrap items-end gap-3"
                    >
                      <input type="hidden" name="subjectType" value="candidate" />
                      <input type="hidden" name="subjectId" value={candidate.id} />
                      <input type="hidden" name="taskId" value={task.id} />
                      <input type="hidden" name="version" value={task.version} />
                      <Field id={`task-note-${task.id}`} label="Resolution note">
                        <input
                          id={`task-note-${task.id}`}
                          name="note"
                          className={INPUT}
                          required
                        />
                      </Field>
                      <button
                        type="submit"
                        name="status"
                        value="resolved"
                        className={BUTTON}
                      >
                        Close task
                      </button>
                      <button
                        type="submit"
                        name="status"
                        value="dismissed"
                        className={SECONDARY}
                      >
                        Dismiss
                      </button>
                    </form>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Section>
      </>
    );
  }

  const detail = await getOpportunityDetail(db, actor, id);
  if (!detail) notFound();
  const {
    opportunity,
    sources,
    evidence,
    latestDecisionByEvidence,
    conflicts,
    matches,
    verifications,
    tasks,
    assignment,
    decisions,
    history,
    provenance,
  } = detail;

  const acceptedEvidence = evidence.filter((row) => row.status === "accepted");
  const openConflicts = conflicts.filter((row) => row.status === "open");
  const openMaterialChange = tasks.some((task) => task.taskType === "material_change");
  const expectedUpdatedAt = opportunity.updated_at.toISOString();
  const coverage = evaluateFieldCoverage(
    {
      providerName: opportunity.provider_name ?? null,
      financialInstrument: opportunity.financial_instrument ?? null,
      fundingMinMinor: opportunity.funding_min_minor ?? null,
      fundingMaxMinor: opportunity.funding_max_minor ?? null,
      fixedAwardMinor: opportunity.fixed_award_minor ?? null,
      currencyCode: opportunity.currency_code ?? null,
      geographicScope: opportunity.geographic_scope,
      geographicRestrictions: opportunity.geographic_restrictions ?? null,
      rollingDeadline: opportunity.rolling_deadline,
      opensAt: opportunity.opens_at ?? null,
      closesAt: opportunity.closes_at ?? null,
      applicationUrl: opportunity.application_url ?? null,
      applicationInstructions: opportunity.application_instructions ?? null,
      lastSourceCheckedAt: opportunity.last_source_checked_at ?? null,
    },
    evidence,
    conflicts,
  );
  const freshness = summariseEvidenceAge(
    evidence.map((row) => ({ claim: row.claim, capturedAt: row.capturedAt })),
  );

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Opportunity"
          title={opportunity.title}
          lead={`${opportunity.provider_name} · ${opportunity.opportunity_type} · status ${opportunity.status}`}
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/review", label: "Review" },
            { href: `/review/opportunity/${opportunity.id}`, label: "Opportunity" },
          ]}
        />
        <ReviewNotice notice={notice} error={error} />
      </div>

      <Section eyebrow="Summary" title="What the record says">
        <dl className="grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-caravan-muted">Funding provider</dt>
            <dd>
              {opportunity.provider_name} ({opportunity.provider_status})
            </dd>
          </div>
          <div>
            <dt className="text-caravan-muted">Closing date</dt>
            <dd>
              {opportunity.closes_at ? formatDate(opportunity.closes_at) : "Not stated"}
            </dd>
          </div>
          <div>
            <dt className="text-caravan-muted">Geographic scope</dt>
            <dd>{opportunity.geographic_scope}</dd>
          </div>
          <div>
            <dt className="text-caravan-muted">Last successful source check</dt>
            <dd>
              {opportunity.last_source_checked_at
                ? `${formatDate(opportunity.last_source_checked_at)} (${daysSince(
                    opportunity.last_source_checked_at,
                  )} ago)`
                : "Never — a reviewer has not confirmed a source yet"}
            </dd>
          </div>
          <div>
            <dt className="text-caravan-muted">Application URL</dt>
            <dd className="break-all">{opportunity.application_url ?? "Not stated"}</dd>
          </div>
          <div>
            <dt className="text-caravan-muted">Merged into</dt>
            <dd>{opportunity.merged_into_opportunity_id ?? "No"}</dd>
          </div>
        </dl>
        {opportunity.merged_into_opportunity_id ? (
          <p className="mt-6 text-sm text-caravan-warning">
            This record is merged into another and cannot be published.
          </p>
        ) : null}
        {openMaterialChange ? (
          <p className="mt-6 text-sm text-caravan-warning">
            A material source change is open. Verification and publication are blocked
            until a reviewer closes it.
          </p>
        ) : null}
      </Section>

      <Section eyebrow="Assignment" title="Who is looking at this">
        {assignment ? (
          <form action={releaseAction} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="subjectType" value="opportunity" />
            <input type="hidden" name="subjectId" value={opportunity.id} />
            <p className="text-sm text-caravan-muted">
              Assigned on {formatDate(assignment.assignedAt)}.
            </p>
            {can(permissions, "review_candidate.assign") ? (
              <>
                <Field id="release-reason-o" label="Release reason">
                  <input id="release-reason-o" name="reason" className={INPUT} required />
                </Field>
                <button type="submit" className={SECONDARY}>
                  Release
                </button>
              </>
            ) : null}
          </form>
        ) : can(permissions, "review_candidate.assign") ? (
          <form action={assignSelfAction}>
            <input type="hidden" name="subjectType" value="opportunity" />
            <input type="hidden" name="subjectId" value={opportunity.id} />
            <button type="submit" className={BUTTON}>
              Assign to me
            </button>
          </form>
        ) : (
          <p className="text-sm text-caravan-muted">Unassigned.</p>
        )}
      </Section>

      <Section eyebrow="Provenance" title="Where this record came from">
        {provenance.length === 0 ? (
          <p className="text-sm text-caravan-muted">
            No discovery execution is linked to this record. It was created outside
            discovery, so provenance has to be established by hand.
          </p>
        ) : (
          <ul className="space-y-3 text-sm">
            {provenance.map((row) => (
              <li key={row.candidateId}>
                <p>
                  {row.sourceName} ({row.sourceSlug}) · run{" "}
                  <span className="font-mono">{row.runId.slice(0, 8)}</span> ·{" "}
                  {row.trigger} · connector {row.connectorId ?? "unknown"}
                  {row.connectorVersion ? ` v${row.connectorVersion}` : ""}
                </p>
                <p className="mt-1 break-all text-caravan-muted">
                  <a href={row.canonicalUrl} target="_blank" rel="noreferrer noopener">
                    {row.canonicalUrl}
                  </a>
                </p>
                <p className="mt-1 text-caravan-muted">
                  retrieved {formatDate(row.retrievedAt)} · HTTP {row.httpStatus ?? "n/a"}{" "}
                  · sha256{" "}
                  <span className="font-mono">{row.contentSha256.slice(0, 12)}…</span>
                </p>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section eyebrow="Field coverage" title="What the evidence supports">
        <p className="mb-4 text-sm text-caravan-muted">
          Each row asks whether an accepted claim of the right kind supports the stored
          value. Nothing here is a decision.
        </p>
        <ul className="space-y-2 text-sm">
          {coverage.map((row) => (
            <li key={row.field} className="flex flex-wrap items-baseline gap-2">
              <span className="font-semibold">{row.label}</span>
              <span
                className={
                  row.state === "confirmed"
                    ? "rounded bg-caravan-success/15 px-2 py-0.5 text-caravan-success"
                    : row.state === "conflicting"
                      ? "rounded bg-caravan-danger/15 px-2 py-0.5 text-caravan-danger"
                      : row.state === "not_confirmed"
                        ? "rounded bg-caravan-warning/15 px-2 py-0.5 text-caravan-warning"
                        : "rounded bg-caravan-charcoal px-2 py-0.5 text-caravan-muted"
                }
              >
                {row.state}
              </span>
              <span className="text-caravan-muted">{row.detail}</span>
            </li>
          ))}
        </ul>
      </Section>

      <Section eyebrow="Evidence freshness" title="How old the claims are">
        {freshness.length === 0 ? (
          <p className="text-sm text-caravan-muted">No claims recorded.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {freshness.map((row, index) => (
              <li key={`${row.claim}-${index}`}>
                <span className="font-semibold">{row.claim}</span> · {row.result.state} ·{" "}
                <span className="text-caravan-muted">{row.result.detail}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section eyebrow="Sources" title="Official pages">
        {sources.length === 0 ? (
          <p className="text-sm text-caravan-muted">No sources recorded.</p>
        ) : (
          <ul className="space-y-6">
            {sources.map((source) => (
              <li
                key={source.id}
                className="rounded-[var(--radius-card)] border border-caravan-line p-5"
              >
                <p className="text-sm">
                  <a href={source.sourceUrl} target="_blank" rel="noreferrer noopener">
                    {source.sourceTitle}
                  </a>
                </p>
                <p className="mt-1 text-sm text-caravan-muted">
                  {source.sourceType} · {source.reliability} · status {source.status} ·
                  retrieved {formatDate(source.retrievedAt)} · last success{" "}
                  {formatDate(source.lastCheckedAt)}
                  {source.lastAttemptedAt
                    ? ` · last attempt ${formatDate(source.lastAttemptedAt)}`
                    : ""}
                </p>
                {can(permissions, "review_source.recheck") ? (
                  <form
                    action={sourceCheckAction}
                    className="mt-4 grid gap-3 sm:grid-cols-4"
                  >
                    <input type="hidden" name="opportunityId" value={opportunity.id} />
                    <input type="hidden" name="sourceId" value={source.id} />
                    <Field id={`check-outcome-${source.id}`} label="Outcome">
                      <select
                        id={`check-outcome-${source.id}`}
                        name="outcome"
                        className={INPUT}
                        defaultValue="ok"
                      >
                        <option value="ok">Page is live and matches</option>
                        <option value="changed">Page changed</option>
                        <option value="unreachable">Page unreachable</option>
                      </select>
                    </Field>
                    <Field id={`check-status-${source.id}`} label="HTTP status">
                      <input
                        id={`check-status-${source.id}`}
                        name="httpStatus"
                        type="number"
                        min={100}
                        max={599}
                        className={INPUT}
                      />
                    </Field>
                    <Field id={`check-note-${source.id}`} label="Note">
                      <input
                        id={`check-note-${source.id}`}
                        name="note"
                        className={INPUT}
                      />
                    </Field>
                    <div className="flex items-end">
                      <button type="submit" className={SECONDARY}>
                        Record check
                      </button>
                    </div>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section
        eyebrow="Evidence"
        title={`${evidence.length} claim${evidence.length === 1 ? "" : "s"}`}
      >
        <form action={detectConflictsAction} className="mb-6">
          <input type="hidden" name="subjectId" value={opportunity.id} />
          <button type="submit" className={SECONDARY}>
            Compare claims for conflicts
          </button>
        </form>
        {evidence.length === 0 ? (
          <p className="text-sm text-caravan-muted">No claims recorded.</p>
        ) : (
          <ul className="space-y-6">
            {evidence.map((claim) => {
              const latest = latestDecisionByEvidence.get(claim.id);
              return (
                <li
                  key={claim.id}
                  className="rounded-[var(--radius-card)] border border-caravan-line p-5"
                >
                  <p className="text-sm font-semibold">
                    {claim.claim} ·{" "}
                    <span className="text-caravan-gold">{claim.status}</span>
                  </p>
                  <p className="mt-1 text-sm">{claim.valueText ?? claim.excerpt}</p>
                  {claim.excerpt ? (
                    <blockquote className="mt-2 border-l-2 border-caravan-gold-dim pl-3 text-sm text-caravan-muted">
                      {claim.excerpt}
                    </blockquote>
                  ) : null}
                  <p className="mt-2 text-xs text-caravan-muted">
                    {claim.sourceLocation ?? "Location not stated"} · captured{" "}
                    {formatDate(claim.capturedAt)}
                    {latest ? ` · last decision ${latest.decision}` : ""}
                  </p>
                  {can(permissions, "review_evidence.accept") ||
                  can(permissions, "review_evidence.reject") ? (
                    <form
                      action={evidenceDecisionAction}
                      className="mt-4 grid gap-3 sm:grid-cols-3"
                    >
                      <input type="hidden" name="subjectType" value="opportunity" />
                      <input type="hidden" name="subjectId" value={opportunity.id} />
                      <input type="hidden" name="evidenceId" value={claim.id} />
                      <Field id={`ev-decision-${claim.id}`} label="Decision">
                        <select
                          id={`ev-decision-${claim.id}`}
                          name="decision"
                          className={INPUT}
                          defaultValue="accept"
                        >
                          {EVIDENCE_DECISIONS.map((entry) => (
                            <option key={entry.value} value={entry.value}>
                              {entry.label}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field id={`ev-reason-${claim.id}`} label="Reason">
                        <input
                          id={`ev-reason-${claim.id}`}
                          name="reason"
                          className={INPUT}
                          required
                        />
                      </Field>
                      <div className="flex items-end">
                        <button type="submit" className={BUTTON}>
                          Record
                        </button>
                      </div>
                    </form>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <Section eyebrow="Conflicts" title={`${openConflicts.length} open`}>
        {conflicts.length === 0 ? (
          <p className="text-sm text-caravan-muted">No conflicts detected.</p>
        ) : (
          <ul className="space-y-4">
            {conflicts.map((conflict) => (
              <li
                key={conflict.id}
                className="rounded-[var(--radius-card)] border border-caravan-line p-5"
              >
                <p className="text-sm">
                  {conflict.claim} · {conflict.status}
                  {conflict.resolution ? ` · ${conflict.resolution}` : ""}
                </p>
                {conflict.status === "open" &&
                can(permissions, "review_evidence.accept") ? (
                  <form
                    action={resolveConflictAction}
                    className="mt-3 grid gap-3 sm:grid-cols-3"
                  >
                    <input type="hidden" name="subjectId" value={opportunity.id} />
                    <input type="hidden" name="conflictId" value={conflict.id} />
                    <Field id={`conf-res-${conflict.id}`} label="Resolution">
                      <select
                        id={`conf-res-${conflict.id}`}
                        name="resolution"
                        className={INPUT}
                      >
                        {CONFLICT_RESOLUTIONS.map((entry) => (
                          <option key={entry.value} value={entry.value}>
                            {entry.label}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field id={`conf-note-${conflict.id}`} label="Note">
                      <input
                        id={`conf-note-${conflict.id}`}
                        name="note"
                        className={INPUT}
                        required
                      />
                    </Field>
                    <div className="flex items-end">
                      <button type="submit" className={BUTTON}>
                        Resolve
                      </button>
                    </div>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section eyebrow="Duplicates" title="Matches against other records">
        {matches.length === 0 ? (
          <p className="text-sm text-caravan-muted">No duplicate matches recorded.</p>
        ) : (
          <ul className="space-y-4">
            {matches.map((match) => (
              <li
                key={match.id}
                className="rounded-[var(--radius-card)] border border-caravan-line p-5"
              >
                <p className="text-sm">
                  <span className="font-mono text-caravan-gold">
                    {match.score_basis_points / 1000}
                  </span>{" "}
                  · {match.method} · {match.status}
                </p>
                <p className="mt-1 text-sm text-caravan-muted">
                  {match.candidate_title ?? "Unknown candidate"}
                </p>
                {match.status === "pending_review" || match.status === "unresolved" ? (
                  <form
                    action={resolveDuplicateAction}
                    className="mt-3 grid gap-3 sm:grid-cols-3"
                  >
                    <input type="hidden" name="subjectType" value="candidate" />
                    <input type="hidden" name="subjectId" value={match.candidate_id} />
                    <input type="hidden" name="matchId" value={match.id} />
                    <Field id={`dup2-decision-${match.id}`} label="Decision">
                      <select
                        id={`dup2-decision-${match.id}`}
                        name="decision"
                        className={INPUT}
                      >
                        {DUPLICATE_DECISIONS.map((entry) => (
                          <option key={entry.value} value={entry.value}>
                            {entry.label}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field id={`dup2-canonical-${match.id}`} label="Canonical record id">
                      <input
                        id={`dup2-canonical-${match.id}`}
                        name="canonicalOpportunityId"
                        className={INPUT}
                        defaultValue={opportunity.id}
                      />
                    </Field>
                    <Field id={`dup2-reason-${match.id}`} label="Reason">
                      <input
                        id={`dup2-reason-${match.id}`}
                        name="reason"
                        className={INPUT}
                        required
                      />
                    </Field>
                    <div className="sm:col-span-3">
                      <button type="submit" className={BUTTON}>
                        Record duplicate decision
                      </button>
                    </div>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section eyebrow="Verification" title="Checklist">
        {verifications.length > 0 ? (
          <p className="mb-6 text-sm text-caravan-muted">
            Latest verification: {verifications[0]?.outcome} on{" "}
            {formatDate(verifications[0]?.createdAt ?? null)}.
          </p>
        ) : (
          <p className="mb-6 text-sm text-caravan-muted">No verification recorded yet.</p>
        )}
        {opportunity.status === "pending_review" &&
        can(permissions, "review_opportunity.verify") ? (
          <form action={verifyAction} className="grid gap-4">
            <input type="hidden" name="opportunityId" value={opportunity.id} />
            <input type="hidden" name="expectedUpdatedAt" value={expectedUpdatedAt} />
            {Object.entries(ITEM_CLAIMS).map(([key, claims]) => {
              const options = acceptedEvidence.filter((row) =>
                (claims as readonly string[]).includes(row.claim),
              );
              return (
                <fieldset
                  key={key}
                  className="rounded-[var(--radius-card)] border border-caravan-line p-4"
                >
                  <legend className="px-2 text-sm font-semibold">
                    {key}
                    {(REQUIRED_ITEMS as readonly string[]).includes(key)
                      ? " (required)"
                      : ""}
                  </legend>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field id={`item-${key}-status`} label="Status">
                      <select
                        id={`item-${key}-status`}
                        name={`item.${key}.status`}
                        className={INPUT}
                        defaultValue="satisfied"
                      >
                        <option value="satisfied">Satisfied</option>
                        <option value="not_applicable">Not applicable</option>
                        <option value="failed">Failed</option>
                      </select>
                    </Field>
                    <Field id={`item-${key}-evidence`} label="Accepted claim">
                      <select
                        id={`item-${key}-evidence`}
                        name={`item.${key}.evidenceId`}
                        className={INPUT}
                        defaultValue=""
                      >
                        <option value="">None</option>
                        {options.map((row) => (
                          <option key={row.id} value={row.id}>
                            {row.claim}: {row.valueText ?? row.excerpt}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field id={`item-${key}-note`} label="Note (required when waived)">
                      <input
                        id={`item-${key}-note`}
                        name={`item.${key}.note`}
                        className={INPUT}
                      />
                    </Field>
                  </div>
                </fieldset>
              );
            })}
            <Field id="verify-reason" label="Verification reason (recorded permanently)">
              <textarea
                id="verify-reason"
                name="reason"
                className={INPUT}
                rows={3}
                required
              />
            </Field>
            <div>
              <button type="submit" className={BUTTON}>
                Record verification
              </button>
            </div>
          </form>
        ) : (
          <p className="text-sm text-caravan-muted">
            Verification is available when the record is under review and you hold the
            verification permission.
          </p>
        )}
      </Section>

      <Section eyebrow="Publication" title="Make it public">
        {opportunity.status === "verified" &&
        can(permissions, "review_opportunity.publish") ? (
          <form action={publishAction} className="grid max-w-2xl gap-3">
            <input type="hidden" name="opportunityId" value={opportunity.id} />
            <input type="hidden" name="expectedUpdatedAt" value={expectedUpdatedAt} />
            <Field id="publish-reason" label="Publication reason">
              <textarea
                id="publish-reason"
                name="reason"
                className={INPUT}
                rows={3}
                required
              />
            </Field>
            <div>
              <button type="submit" className={BUTTON}>
                Publish
              </button>
            </div>
          </form>
        ) : (
          <p className="text-sm text-caravan-muted">
            Only a verified record can be published, and publication needs its own
            permission.
          </p>
        )}
      </Section>

      <Section eyebrow="Lifecycle" title="Other decisions">
        <div className="grid gap-6 lg:grid-cols-2">
          {[
            {
              action: rejectAction,
              permission: "review_opportunity.reject" as const,
              label: "Reject",
              help: "Move the record out of review with a reason.",
            },
            {
              action: returnToDraftAction,
              permission: "review_candidate.edit" as const,
              label: "Return to draft",
              help: "Send the record back for correction.",
            },
            {
              action: withdrawAction,
              permission: "review_opportunity.withdraw" as const,
              label: "Withdraw",
              help: "The funder has withdrawn the programme.",
            },
            {
              action: archiveAction,
              permission: "review_opportunity.archive" as const,
              label: "Archive",
              help: "Keep the record but remove it from active use.",
            },
          ].map((entry) => (
            <div key={entry.label}>
              {can(permissions, entry.permission) ? (
                <form action={entry.action} className="grid gap-3">
                  <input type="hidden" name="opportunityId" value={opportunity.id} />
                  <Field id={`lifecycle-${entry.label}`} label={`${entry.label} reason`}>
                    <input
                      id={`lifecycle-${entry.label}`}
                      name="reason"
                      className={INPUT}
                      required
                    />
                  </Field>
                  <p className="text-xs text-caravan-muted">{entry.help}</p>
                  <div>
                    <button type="submit" className={SECONDARY}>
                      {entry.label}
                    </button>
                  </div>
                </form>
              ) : null}
            </div>
          ))}
        </div>
      </Section>

      <Section eyebrow="Tasks" title="Open work">
        {tasks.length === 0 ? (
          <p className="text-sm text-caravan-muted">No open tasks.</p>
        ) : (
          <ul className="space-y-4">
            {tasks.map((task) => (
              <li
                key={task.id}
                className="rounded-[var(--radius-card)] border border-caravan-line p-5"
              >
                <p className="text-sm font-semibold">
                  {task.taskType} · priority {task.priority}
                </p>
                <p className="mt-1 text-sm text-caravan-muted">{task.reason}</p>
                {can(permissions, "review_candidate.edit") ? (
                  <form
                    action={resolveTaskAction}
                    className="mt-3 flex flex-wrap items-end gap-3"
                  >
                    <input type="hidden" name="subjectType" value="opportunity" />
                    <input type="hidden" name="subjectId" value={opportunity.id} />
                    <input type="hidden" name="taskId" value={task.id} />
                    <input type="hidden" name="version" value={task.version} />
                    <Field id={`task-note-o-${task.id}`} label="Resolution note">
                      <input
                        id={`task-note-o-${task.id}`}
                        name="note"
                        className={INPUT}
                        required
                      />
                    </Field>
                    <button
                      type="submit"
                      name="status"
                      value="resolved"
                      className={BUTTON}
                    >
                      Close task
                    </button>
                    <button
                      type="submit"
                      name="status"
                      value="dismissed"
                      className={SECONDARY}
                    >
                      Dismiss
                    </button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section eyebrow="History" title="Status and decisions">
        <div className="grid gap-8 lg:grid-cols-2">
          <div>
            <h3 className="text-sm font-semibold tracking-[0.12em] text-caravan-muted uppercase">
              Status history
            </h3>
            <ul className="mt-3 space-y-2 text-sm">
              {history.map((row) => (
                <li key={row.id}>
                  {formatDate(row.createdAt)} · {row.fromStatus ?? "—"} → {row.toStatus}
                  {row.reason ? ` · ${row.reason}` : ""}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="text-sm font-semibold tracking-[0.12em] text-caravan-muted uppercase">
              Review decisions
            </h3>
            <ul className="mt-3 space-y-2 text-sm">
              {decisions.length === 0 ? (
                <li className="text-caravan-muted">No decisions recorded.</li>
              ) : (
                decisions.map((decision) => (
                  <li key={decision.id}>
                    {formatDate(decision.createdAt)} · {decision.decision} ·{" "}
                    {decision.reason}
                  </li>
                ))
              )}
            </ul>
          </div>
        </div>
      </Section>
    </>
  );
}
