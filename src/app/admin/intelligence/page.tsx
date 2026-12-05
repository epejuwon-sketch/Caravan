import { redirect } from "next/navigation";

import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { AppError } from "@/lib/errors";
import { pageMetadata } from "@/lib/seo";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";
import { intelligenceStatus } from "@/modules/intelligence/service";

import { testIntelligenceAction } from "../actions";

export const metadata = pageMetadata({
  title: "AI intelligence",
  description: "Gemini provider configuration, usage, budget and evidence policy.",
  path: "/admin/intelligence",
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

function micros(value: number | null): string {
  if (value === null) return "COST_UNKNOWN";
  return `$${(value / 1_000_000).toFixed(6)}`;
}

function Stat({
  label,
  value,
  detail,
}: {
  label: string;
  value: number | string;
  detail?: string | undefined;
}) {
  return (
    <div className="rounded-lg border border-caravan-line p-4">
      <p className="text-xs tracking-[0.12em] text-caravan-muted uppercase">{label}</p>
      <p className="mt-2 text-2xl text-caravan-ink">{value}</p>
      {detail ? <p className="mt-1 text-xs text-caravan-muted">{detail}</p> : null}
    </div>
  );
}

export default async function AdminIntelligencePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await getActor();
  if (!actor) redirect("/login?next=/admin/intelligence");

  let status;
  try {
    status = await intelligenceStatus(getDatabase());
  } catch (error) {
    if (error instanceof AppError && error.code === "FORBIDDEN") {
      redirect("/admin?error=AI%20configuration%20requires%20platform%20operation.");
    }
    throw error;
  }

  const query = await searchParams;
  const notice = typeof query.notice === "string" ? query.notice : undefined;
  const error = typeof query.error === "string" ? query.error : undefined;
  const { usage } = status;

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Administration"
          title="AI intelligence"
          lead="Every figure below is counted from recorded provider calls. Gemini proposes evidence-checked suggestions; a reviewer decides, and nothing here publishes an opportunity."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/admin", label: "Administration" },
            { href: "/admin/intelligence", label: "AI intelligence" },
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

      <Section eyebrow="Provider" title="Gemini connection">
        <p className="text-sm text-caravan-muted">
          Status{" "}
          <span className="text-caravan-ink">
            {status.configured ? "configured" : "NOT_CONFIGURED"}
          </span>{" "}
          · model <span className="text-caravan-ink">{status.model}</span> · prompt{" "}
          {status.promptVersion} · timeout {status.timeoutMs}ms · retries{" "}
          {status.maxRetries}
        </p>
        {status.problems.length > 0 ? (
          <ul className="mt-2 space-y-1 text-xs text-caravan-gold">
            {status.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        ) : null}
        <p className="mt-2 text-xs text-caravan-muted">
          Last success {formatDate(usage.day.lastSuccessAt)} · last failure{" "}
          {formatDate(usage.day.lastFailureAt)}
        </p>
        <form action={testIntelligenceAction} className="mt-4">
          <button
            type="submit"
            className="rounded border border-caravan-line px-4 py-2 text-sm text-caravan-ink"
            disabled={!status.configured}
          >
            Send a live provider request
          </button>
        </form>
        <p className="mt-2 text-xs text-caravan-muted">
          The button makes one real request and records it. It is disabled while the
          provider is not configured, because a simulated answer is not evidence of a
          working key.
        </p>
      </Section>

      <Section eyebrow="Usage" title="Last 24 hours">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Requests" value={usage.day.requests} />
          <Stat label="Succeeded" value={usage.day.succeeded} />
          <Stat label="Failed" value={usage.day.failed} />
          <Stat
            label="Unpriced calls"
            value={usage.day.unpricedRequests}
            detail="Succeeded calls with no known rate card"
          />
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Prompt tokens" value={usage.day.promptTokens} />
          <Stat label="Output tokens" value={usage.day.outputTokens} />
          <Stat
            label="Average latency"
            value={
              usage.day.avgLatencyMs === null ? "n/a" : `${usage.day.avgLatencyMs}ms`
            }
            detail={
              usage.day.maxLatencyMs === null
                ? undefined
                : `max ${usage.day.maxLatencyMs}ms`
            }
          />
          <Stat
            label="Estimated cost"
            value={
              usage.costStatus === "COST_UNKNOWN"
                ? "COST_UNKNOWN"
                : micros(usage.day.estimatedCostMicros)
            }
            detail={usage.pricing ? `from ${usage.pricing.sourceUrl}` : "no rate card"}
          />
        </div>
        <p className="mt-2 text-xs text-caravan-muted">
          Seven days: {usage.week.requests} requests · {usage.week.totalTokens} tokens ·{" "}
          {usage.week.estimatedCostMicros === null
            ? "COST_UNKNOWN"
            : micros(usage.week.estimatedCostMicros)}
        </p>
        {usage.pricing ? (
          <p className="mt-1 text-xs text-caravan-muted">
            Rate card verified {usage.pricing.verifiedOn}: $
            {usage.pricing.inputPerMillionUsd.toFixed(2)} per 1M input, $
            {usage.pricing.outputPerMillionUsd.toFixed(2)} per 1M output.{" "}
            {usage.pricing.note}
          </p>
        ) : null}
      </Section>

      <Section eyebrow="Budget" title="Limits">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat
            label="Requests used"
            value={`${usage.budget.requests} / ${usage.budget.maxRequests}`}
            detail={`${usage.budget.remainingRequests} remaining in a ${usage.budget.windowHours}h window`}
          />
          <Stat
            label="Spend used"
            value={micros(usage.budget.spentMicros)}
            detail={
              usage.budget.maxSpendMicros === null
                ? "Spend cap disabled"
                : `of ${micros(usage.budget.maxSpendMicros)}`
            }
          />
          <Stat
            label="Remaining spend"
            value={micros(usage.budget.remainingMicros)}
            detail={usage.budget.maxSpendMicros === null ? "no cap" : "until the cap"}
          />
          <Stat
            label="Budget state"
            value={usage.budget.exhausted ? "EXHAUSTED" : "AVAILABLE"}
            detail={usage.budget.reason ?? undefined}
          />
        </div>
        <p className="mt-2 text-xs text-caravan-muted">
          Per-request ceilings: {status.maxInputChars} input characters,{" "}
          {status.maxOutputTokens} output tokens, {status.requestsPerMinute} requests per
          minute, {status.maxRequestsPerRun} per run.
        </p>
      </Section>

      <Section eyebrow="Evidence" title="Suggestion quality">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Suggestions stored" value={status.suggestions.total} />
          <Stat
            label="Evidence-verified"
            value={status.suggestions.verified}
            detail="explicit claim with a located quote"
          />
          <Stat
            label="Dropped"
            value={status.suggestions.dropped}
            detail="no locatable quote"
          />
          <Stat
            label="Ambiguous or inferred"
            value={status.suggestions.ambiguous + status.suggestions.inferred}
            detail="kept for a reviewer, never verified"
          />
        </div>
        <p className="mt-2 text-xs text-caravan-muted">
          A model call never changes an opportunity&apos;s verification or publication
          status. Suggestions are advisory until a reviewer accepts them.
        </p>
      </Section>

      <Section eyebrow="Diagnostics" title="Recent failures">
        {status.recentFailures.length === 0 ? (
          <p className="text-sm text-caravan-muted">No failed calls recorded.</p>
        ) : (
          <ul className="space-y-1 text-sm text-caravan-ink">
            {status.recentFailures.map((failure) => (
              <li key={failure.id} className="flex justify-between gap-4">
                <span className="text-caravan-muted">
                  {formatDate(failure.createdAt)} · {failure.purpose}
                </span>
                <span>{failure.errorCategory ?? "unknown"}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-caravan-muted">
          Error categories are coarse by design. Provider messages can echo a credential,
          so they are redacted before storage and never shown here.
        </p>
      </Section>
    </>
  );
}
