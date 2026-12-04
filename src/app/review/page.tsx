import Link from "next/link";
import { redirect } from "next/navigation";

import { ReviewNotice } from "@/components/review/notice";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";
import { getReviewerAccess } from "@/modules/review/authorisation";
import { getReviewQueue } from "@/modules/review/queue";
import {
  REVIEW_QUEUE_CATEGORIES,
  type ReviewQueueCategory,
} from "@/modules/database/repositories/review";

export const metadata = pageMetadata({
  title: "Review queue",
  description: "Internal review queue for CARAVAN opportunities.",
  path: "/review",
  noindex: true,
});

export const dynamic = "force-dynamic";

const CATEGORY_LABELS: Record<ReviewQueueCategory, string> = {
  new_candidate: "New candidate",
  draft: "Draft",
  pending_evidence: "Pending evidence",
  duplicate: "Duplicate",
  conflict: "Conflict",
  material_change: "Material change",
  expired: "Expired",
  withdrawn: "Withdrawn",
  reverification: "Re-verification",
  reconsideration: "Reconsideration",
};

function readParam(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

export default async function ReviewQueuePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await getActor();
  if (!actor) redirect("/login?next=/review");

  const db = getDatabase();
  const access = await getReviewerAccess(db, actor);
  const params = await searchParams;
  const notice = readParam(params.notice);
  const error = readParam(params.error);

  if (!access || access.status !== "active") {
    return (
      <Section eyebrow="Review" title="Reviewer access required">
        <p className="max-w-2xl text-sm leading-relaxed text-caravan-muted">
          This area is limited to reviewers who have been granted authority by an
          operator. Your account has no active reviewer grant.
        </p>
      </Section>
    );
  }

  if (!access.permissions.includes("review_queue.read")) {
    return (
      <Section eyebrow="Review" title="Queue access not granted">
        <p className="max-w-2xl text-sm leading-relaxed text-caravan-muted">
          Your reviewer grant does not include the review queue.
        </p>
      </Section>
    );
  }

  const categoryParam = readParam(params.category);
  const category = (REVIEW_QUEUE_CATEGORIES as readonly string[]).includes(
    categoryParam ?? "",
  )
    ? (categoryParam as ReviewQueueCategory)
    : undefined;
  const status = readParam(params.status) ?? undefined;
  const countryCode = readParam(params.country)?.toUpperCase();
  const olderThanDays = Number(readParam(params.older) ?? "");
  const query = readParam(params.q) ?? undefined;
  const page = Math.max(Number(readParam(params.page) ?? "1") || 1, 1);
  const unassigned = readParam(params.unassigned) === "1";
  const limit = 25;

  const result = await getReviewQueue(db, actor, {
    category,
    status,
    countryCode: countryCode || undefined,
    query,
    unassigned,
    olderThanDays:
      Number.isFinite(olderThanDays) && olderThanDays > 0 ? olderThanDays : undefined,
    limit,
    offset: (page - 1) * limit,
  });

  const pageCount = Math.max(Math.ceil(result.total / limit), 1);

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Review"
          title="Review queue"
          lead="Discovered records, drafts, evidence and source changes waiting for a human decision. Nothing here is visible to the public."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/review", label: "Review" },
          ]}
        />
        <ReviewNotice notice={notice} error={error} />
      </div>

      <Section eyebrow="Overview" title="Work by category">
        <ul className="flex flex-wrap gap-3">
          <li>
            <Link
              href="/review"
              aria-current={category ? undefined : "page"}
              className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm no-underline ${
                category
                  ? "border-caravan-line text-caravan-muted hover:text-caravan-ink"
                  : "border-caravan-gold text-caravan-gold"
              }`}
            >
              All <span className="font-mono">{result.total}</span>
            </Link>
          </li>
          {REVIEW_QUEUE_CATEGORIES.map((key) => (
            <li key={key}>
              <Link
                href={`/review?category=${key}`}
                aria-current={category === key ? "page" : undefined}
                className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm no-underline ${
                  category === key
                    ? "border-caravan-gold text-caravan-gold"
                    : "border-caravan-line text-caravan-muted hover:text-caravan-ink"
                }`}
              >
                {CATEGORY_LABELS[key]}
                <span className="font-mono">{result.counts[key]}</span>
              </Link>
            </li>
          ))}
        </ul>
      </Section>

      <Section eyebrow="Filters" title="Narrow the queue">
        <form method="get" action="/review" className="grid gap-4 lg:grid-cols-5">
          <div className="flex flex-col gap-2 text-sm text-caravan-muted lg:col-span-2">
            <label htmlFor="review-q">Search</label>
            <input
              id="review-q"
              type="search"
              name="q"
              defaultValue={query ?? ""}
              placeholder="Title or funder"
              className="rounded-md border border-caravan-line bg-caravan-charcoal px-3 py-2 text-caravan-ink"
            />
          </div>
          <div className="flex flex-col gap-2 text-sm text-caravan-muted">
            <label htmlFor="review-category">Category</label>
            <select
              id="review-category"
              name="category"
              defaultValue={category ?? ""}
              className="rounded-md border border-caravan-line bg-caravan-charcoal px-3 py-2 text-caravan-ink"
            >
              <option value="">All</option>
              {REVIEW_QUEUE_CATEGORIES.map((key) => (
                <option key={key} value={key}>
                  {CATEGORY_LABELS[key]}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-2 text-sm text-caravan-muted">
            <label htmlFor="review-status">Record status</label>
            <input
              id="review-status"
              name="status"
              defaultValue={status ?? ""}
              placeholder="draft, pending_review…"
              className="rounded-md border border-caravan-line bg-caravan-charcoal px-3 py-2 text-caravan-ink"
            />
          </div>
          <div className="flex flex-col gap-2 text-sm text-caravan-muted">
            <label htmlFor="review-country">Country</label>
            <input
              id="review-country"
              name="country"
              maxLength={2}
              defaultValue={countryCode ?? ""}
              placeholder="NG"
              className="rounded-md border border-caravan-line bg-caravan-charcoal px-3 py-2 text-caravan-ink"
            />
          </div>
          <div className="flex flex-col gap-2 text-sm text-caravan-muted">
            <label htmlFor="review-older">Older than (days)</label>
            <input
              id="review-older"
              name="older"
              type="number"
              min={1}
              defaultValue={olderThanDays > 0 ? olderThanDays : ""}
              className="rounded-md border border-caravan-line bg-caravan-charcoal px-3 py-2 text-caravan-ink"
            />
          </div>
          <div className="flex items-center gap-2 text-sm text-caravan-muted lg:col-span-2">
            <input
              id="review-unassigned"
              name="unassigned"
              type="checkbox"
              value="1"
              defaultChecked={unassigned}
              className="size-4 rounded border-caravan-line"
            />
            <label htmlFor="review-unassigned">Only unassigned work</label>
          </div>
          <div className="flex items-end lg:col-span-3">
            <button
              type="submit"
              className="rounded-full bg-caravan-gold px-5 py-2 text-sm font-semibold text-caravan-black hover:bg-caravan-gold-bright"
            >
              Apply filters
            </button>
          </div>
        </form>
      </Section>

      <Section
        eyebrow="Queue"
        title={`${result.total} item${result.total === 1 ? "" : "s"}`}
      >
        {result.rows.length === 0 ? (
          <p className="text-sm text-caravan-muted">
            Nothing is waiting in this view. An empty queue is a good sign, not a
            guarantee that every record is current.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-[var(--radius-card)] border border-caravan-line bg-caravan-charcoal [&_tbody_tr:hover]:bg-caravan-graphite/40 [&_td]:px-4 [&_td:first-child]:pl-5 [&_td:last-child]:pr-5 [&_th]:px-4 [&_th:first-child]:pl-5 [&_th:last-child]:pr-5">
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">
                Review queue items with priority, source and outstanding work
              </caption>
              <thead>
                <tr className="border-b border-caravan-line text-xs tracking-[0.12em] text-caravan-muted uppercase">
                  <th scope="col" className="py-3 pr-4">
                    Priority
                  </th>
                  <th scope="col" className="py-3 pr-4">
                    Record
                  </th>
                  <th scope="col" className="py-3 pr-4">
                    Category
                  </th>
                  <th scope="col" className="py-3 pr-4">
                    Source
                  </th>
                  <th scope="col" className="py-3 pr-4">
                    Status
                  </th>
                  <th scope="col" className="py-3 pr-4">
                    Age
                  </th>
                  <th scope="col" className="py-3 pr-4">
                    Open work
                  </th>
                  <th scope="col" className="py-3">
                    Assigned
                  </th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row) => (
                  <tr
                    key={`${row.category}-${row.subjectType}-${row.subjectId}`}
                    className="border-b border-caravan-line/60 align-top"
                  >
                    <td className="py-4 pr-4 font-mono text-caravan-gold">
                      {row.priority}
                    </td>
                    <td className="py-4 pr-4">
                      <Link
                        href={`/review/${row.subjectType}/${row.subjectId}`}
                        className="font-medium text-caravan-ink no-underline hover:text-caravan-gold"
                      >
                        {row.title}
                      </Link>
                      <p className="mt-1 text-xs text-caravan-muted">
                        {row.providerName ?? "Provider not stated"}
                        {row.countryCode ? ` · ${row.countryCode}` : ""}
                      </p>
                    </td>
                    <td className="py-4 pr-4 text-caravan-muted">
                      {CATEGORY_LABELS[row.category]}
                    </td>
                    <td className="py-4 pr-4 text-caravan-muted">
                      {row.sourceName ?? "—"}
                    </td>
                    <td className="py-4 pr-4 text-caravan-muted">{row.status}</td>
                    <td className="py-4 pr-4 text-caravan-muted">
                      {row.lastCheckedAt ? "checked" : "never checked"}
                    </td>
                    <td className="py-4 pr-4 text-caravan-muted">
                      {row.pendingClaims > 0 ? `${row.pendingClaims} claims · ` : ""}
                      {row.openConflicts > 0 ? `${row.openConflicts} conflicts · ` : ""}
                      {row.duplicateCount > 0 ? `${row.duplicateCount} matches` : ""}
                      {row.pendingClaims + row.openConflicts + row.duplicateCount === 0
                        ? "—"
                        : ""}
                    </td>
                    <td className="py-4 text-caravan-muted">
                      {row.assignedReviewerId ? "Assigned" : "Unassigned"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {pageCount > 1 ? (
          <nav aria-label="Queue pages" className="mt-8 flex items-center gap-4 text-sm">
            {page > 1 ? (
              <Link
                href={`/review?page=${page - 1}${category ? `&category=${category}` : ""}`}
              >
                Previous
              </Link>
            ) : null}
            <span className="text-caravan-muted">
              Page {page} of {pageCount}
            </span>
            {page < pageCount ? (
              <Link
                href={`/review?page=${page + 1}${category ? `&category=${category}` : ""}`}
              >
                Next
              </Link>
            ) : null}
          </nav>
        ) : null}
      </Section>
    </>
  );
}
