import { redirect } from "next/navigation";

import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { AppError } from "@/lib/errors";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";
import { discoveryOverview } from "@/modules/discovery/overview";
import { schedulerConfigured } from "@/modules/discovery/scheduling/trigger";
import { intelligenceStatus } from "@/modules/intelligence/service";

export const metadata = pageMetadata({
  title: "Global discovery",
  description: "Discovery engine, source governance and intelligence status.",
  path: "/admin/discovery",
  noindex: true,
});

export const dynamic = "force-dynamic";

function formatDate(value: Date | string | null): string {
  if (!value) return "Never";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime())
    ? "Never"
    : date.toISOString().replace(".000Z", "Z");
}

function Stat({
  label,
  value,
  detail,
}: {
  label: string;
  value: number | string;
  detail?: string;
}) {
  return (
    <div className="rounded-lg border border-caravan-line p-4">
      <p className="text-xs tracking-[0.12em] text-caravan-muted uppercase">{label}</p>
      <p className="mt-2 text-2xl text-caravan-ink">{value}</p>
      {detail ? <p className="mt-1 text-xs text-caravan-muted">{detail}</p> : null}
    </div>
  );
}

export default async function AdminDiscoveryPage() {
  const actor = await getActor();
  if (!actor) redirect("/login?next=/admin/discovery");

  let overview;
  let intelligence;
  try {
    const db = getDatabase();
    [overview, intelligence] = await Promise.all([
      discoveryOverview(db, actor),
      intelligenceStatus(db),
    ]);
  } catch (error) {
    if (error instanceof AppError && error.code === "FORBIDDEN") {
      redirect("/admin?error=Discovery%20oversight%20requires%20reviewer%20access.");
    }
    throw error;
  }

  // Configuration is not evidence that a schedule works: the state only reads
  // VERIFIED once a run this endpoint started has completed.
  const schedulerState = !schedulerConfigured()
    ? "NOT_CONFIGURED"
    : overview.scheduler.lastScheduledAt === null
      ? "CONFIGURED_NOT_YET_VERIFIED"
      : "VERIFIED";

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Administration"
          title="Global discovery"
          lead="Every figure below is counted from discovery and opportunity records. Nothing here is seeded, estimated or simulated."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/admin", label: "Administration" },
            { href: "/admin/discovery", label: "Global discovery" },
          ]}
        />
      </div>

      <Section eyebrow="Engine" title="Operational status">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat
            label="Registered sources"
            value={overview.sources.total}
            detail={`${overview.sources.activeApproved} active and governance-approved`}
          />
          <Stat
            label="Awaiting governance"
            value={overview.sources.awaitingGovernance}
            detail="Discovered or under review; never fetched"
          />
          <Stat
            label="Runs recorded"
            value={overview.runs.total}
            detail={`${overview.runs.last7Days} in the last 7 days`}
          />
          <Stat
            label="Last completed run"
            value={overview.runs.lastCompletedAt ? "Yes" : "None"}
            detail={formatDate(overview.runs.lastCompletedAt)}
          />
        </div>
        <dl className="mt-4 grid gap-2 text-xs text-caravan-muted sm:grid-cols-2">
          <div>
            <dt className="inline text-caravan-ink">Scheduler: </dt>
            <dd className="inline">{schedulerState}</dd>
          </div>
          <div>
            <dt className="inline text-caravan-ink">Failures (7 days): </dt>
            <dd className="inline">{overview.runs.failures7Days}</dd>
          </div>
          <div>
            <dt className="inline text-caravan-ink">New candidates (7 days): </dt>
            <dd className="inline">{overview.runs.newCandidates7Days}</dd>
          </div>
          <div>
            <dt className="inline text-caravan-ink">Sources never retrieved: </dt>
            <dd className="inline">{overview.sources.neverRetrieved}</dd>
          </div>
        </dl>
      </Section>

      <Section eyebrow="Intelligence" title="Gemini connection">
        <p className="text-sm text-caravan-muted">
          Provider{" "}
          <span className="text-caravan-ink">
            {intelligence.configured ? "configured" : "NOT_CONFIGURED"}
          </span>{" "}
          · model <span className="text-caravan-ink">{intelligence.model}</span> · timeout{" "}
          {intelligence.timeoutMs}ms · retries {intelligence.maxRetries}
        </p>
        {intelligence.problems.length > 0 ? (
          <ul className="mt-2 space-y-1 text-xs text-caravan-gold">
            {intelligence.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        ) : null}
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Model calls" value={intelligence.invocations.total} />
          <Stat label="Succeeded" value={intelligence.invocations.succeeded} />
          <Stat label="Failed" value={intelligence.invocations.failed} />
          <Stat
            label="Evidence-checked claims"
            value={intelligence.suggestions.verified}
            detail={`${intelligence.suggestions.dropped} claims dropped for lack of a locatable quote`}
          />
        </div>
        <p className="mt-2 text-xs text-caravan-muted">
          Average latency{" "}
          {intelligence.invocations.avgLatencyMs === null
            ? "n/a"
            : `${intelligence.invocations.avgLatencyMs}ms`}{" "}
          · last success {formatDate(intelligence.invocations.lastSuccessAt)}
        </p>
      </Section>

      <Section eyebrow="Pipeline" title="Candidates and opportunities">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Candidates" value={overview.candidates.total} />
          <Stat label="Awaiting review" value={overview.candidates.awaitingReview} />
          <Stat label="Published" value={overview.opportunities.published} />
          <Stat
            label="Expired or withdrawn"
            value={overview.opportunities.expiredOrWithdrawn}
          />
        </div>
        <div className="mt-4 grid gap-6 sm:grid-cols-2">
          <div>
            <h3 className="text-xs tracking-[0.12em] text-caravan-muted uppercase">
              Sources by status
            </h3>
            <ul className="mt-2 space-y-1 text-sm text-caravan-ink">
              {overview.sources.byStatus.length === 0 ? (
                <li className="text-caravan-muted">No sources registered.</li>
              ) : (
                overview.sources.byStatus.map((row) => (
                  <li key={row.status} className="flex justify-between">
                    <span className="text-caravan-muted">
                      {row.status.replace(/_/g, " ")}
                    </span>
                    <span>{row.count}</span>
                  </li>
                ))
              )}
            </ul>
          </div>
          <div>
            <h3 className="text-xs tracking-[0.12em] text-caravan-muted uppercase">
              Opportunities by status
            </h3>
            <ul className="mt-2 space-y-1 text-sm text-caravan-ink">
              {overview.opportunities.byStatus.length === 0 ? (
                <li className="text-caravan-muted">No opportunities recorded.</li>
              ) : (
                overview.opportunities.byStatus.map((row) => (
                  <li key={row.status} className="flex justify-between">
                    <span className="text-caravan-muted">{row.status}</span>
                    <span>{row.count}</span>
                  </li>
                ))
              )}
            </ul>
          </div>
        </div>
      </Section>

      <Section eyebrow="Coverage" title="Where records exist">
        <div className="grid gap-6 sm:grid-cols-2">
          <div>
            <h3 className="text-xs tracking-[0.12em] text-caravan-muted uppercase">
              Countries with records
            </h3>
            <ul className="mt-2 space-y-1 text-sm text-caravan-ink">
              {overview.coverage.countries.length === 0 ? (
                <li className="text-caravan-muted">No opportunity countries recorded.</li>
              ) : (
                overview.coverage.countries.map((row) => (
                  <li key={row.code} className="flex justify-between">
                    <span className="text-caravan-muted">{row.code}</span>
                    <span>{row.count}</span>
                  </li>
                ))
              )}
            </ul>
          </div>
          <div>
            <h3 className="text-xs tracking-[0.12em] text-caravan-muted uppercase">
              Instruments
            </h3>
            <ul className="mt-2 space-y-1 text-sm text-caravan-ink">
              {overview.coverage.instruments.length === 0 ? (
                <li className="text-caravan-muted">No instruments recorded.</li>
              ) : (
                overview.coverage.instruments.map((row) => (
                  <li key={row.instrument} className="flex justify-between">
                    <span className="text-caravan-muted">{row.instrument}</span>
                    <span>{row.count}</span>
                  </li>
                ))
              )}
            </ul>
          </div>
        </div>
      </Section>

      <Section eyebrow="History" title="Recent executions">
        {overview.recentRuns.length === 0 ? (
          <p className="text-sm text-caravan-muted">No discovery runs recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="text-xs tracking-[0.12em] text-caravan-muted uppercase">
                  <th className="py-2 pr-4">Source</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Trigger</th>
                  <th className="py-2 pr-4">Started</th>
                  <th className="py-2 pr-4">Retrieved</th>
                  <th className="py-2 pr-4">Extracted</th>
                  <th className="py-2 pr-4">Drafts</th>
                  <th className="py-2 pr-4">Duplicates</th>
                </tr>
              </thead>
              <tbody>
                {overview.recentRuns.map((run) => (
                  <tr key={run.id} className="border-t border-caravan-line">
                    <td className="py-2 pr-4 text-caravan-ink">
                      {run.sourceName ?? run.sourceId}
                    </td>
                    <td className="py-2 pr-4 text-caravan-muted">{run.status}</td>
                    <td className="py-2 pr-4 text-caravan-muted">{run.trigger}</td>
                    <td className="py-2 pr-4 text-caravan-muted">
                      {formatDate(run.startedAt)}
                    </td>
                    <td className="py-2 pr-4 text-caravan-muted">{run.retrievedCount}</td>
                    <td className="py-2 pr-4 text-caravan-muted">{run.extractedCount}</td>
                    <td className="py-2 pr-4 text-caravan-muted">{run.draftCount}</td>
                    <td className="py-2 pr-4 text-caravan-muted">{run.duplicateCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="mt-4 space-y-1 text-xs text-caravan-muted">
          <p>
            {schedulerState === "VERIFIED"
              ? `Daily schedule verified: ${overview.scheduler.scheduledRuns} run(s) started by the scheduler, the last completed ${formatDate(overview.scheduler.lastScheduledAt)}.`
              : schedulerState === "CONFIGURED_NOT_YET_VERIFIED"
                ? "A scheduler credential is configured, but no run started by the scheduler has completed yet, so the schedule is not verified."
                : "Daily scheduling is not configured in this environment. Runs above were started manually by a reviewer."}
          </p>
          <p>
            Sources due now {overview.scheduler.dueNow} · overdue{" "}
            {overview.scheduler.overdue} (a source that has missed two polling cycles) ·
            scheduled failures in 7 days {overview.scheduler.scheduledFailures7Days}
          </p>
          <p>
            The scheduler calls <code>/api/cron/discovery</code> with{" "}
            <code>DISCOVERY_SCHEDULER_SECRET</code> as a bearer token. It starts the same
            runs a reviewer would: governance-approved sources only, drafts never
            publications.
          </p>
        </div>
      </Section>
    </>
  );
}
