import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { AppError } from "@/lib/errors";
import { parseAuditFilters } from "@/modules/audit/filters";
import { listOrganisationAudit } from "@/modules/audit/query";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";

export const metadata = pageMetadata({
  title: "Organisation audit history",
  description: "Append-only audit events for this organisation.",
  path: "/organisation",
  noindex: true,
});

export const dynamic = "force-dynamic";

function toQuery(
  entries: Record<string, string | string[] | undefined>,
  overrides: Record<string, string> = {},
): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(entries)) {
    if (typeof value === "string" && value.length > 0) params.set(key, value);
  }
  for (const [key, value] of Object.entries(overrides)) params.set(key, value);
  return params.toString();
}

export default async function OrganisationAuditPage({
  params,
  searchParams,
}: {
  params: Promise<{ organisationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await getActor();
  const { organisationId } = await params;
  if (!actor) redirect(`/login?next=/organisation/${organisationId}/audit`);

  const query = await searchParams;
  const db = getDatabase();

  let page;
  try {
    const url = new URL(
      `http://internal/organisation/${organisationId}/audit?${toQuery(query)}`,
    );
    page = await listOrganisationAudit(db, actor, organisationId, parseAuditFilters(url));
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND") notFound();
    if (error instanceof AppError && error.code === "FORBIDDEN") {
      redirect(
        `/organisation/${organisationId}?error=Audit%20history%20is%20restricted.`,
      );
    }
    if (error instanceof AppError && error.code === "BAD_REQUEST") {
      redirect(
        `/organisation/${organisationId}/audit?error=${encodeURIComponent(error.message)}`,
      );
    }
    throw error;
  }

  const filterError = typeof query.error === "string" ? query.error : undefined;
  const exportHref = `/api/v1/organisations/${organisationId}/audit/export?${toQuery(query)}`;

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Organisation"
          title="Audit history"
          lead="Events are append-only. This view never edits or deletes history, and personal or secret values are redacted before display."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/organisation", label: "Organisations" },
            { href: `/organisation/${organisationId}`, label: "Workspace" },
            { href: `/organisation/${organisationId}/audit`, label: "Audit" },
          ]}
        />
      </div>

      <Section eyebrow="Filter" title="Search events">
        <form method="get" className="flex max-w-3xl flex-wrap items-end gap-3 text-sm">
          <label className="min-w-48 flex-1">
            <span className="text-caravan-muted">Event type contains</span>
            <input
              className="mt-1 w-full rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-caravan-ink"
              name="eventType"
              defaultValue={typeof query.eventType === "string" ? query.eventType : ""}
            />
          </label>
          <label className="min-w-40 flex-1">
            <span className="text-caravan-muted">Search</span>
            <input
              className="mt-1 w-full rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-caravan-ink"
              name="search"
              defaultValue={typeof query.search === "string" ? query.search : ""}
            />
          </label>
          <label>
            <span className="text-caravan-muted">Result</span>
            <select
              className="mt-1 rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-caravan-ink"
              name="result"
              defaultValue={typeof query.result === "string" ? query.result : ""}
            >
              <option value="">Any</option>
              <option value="success">Success</option>
              <option value="failure">Failure</option>
            </select>
          </label>
          <button
            type="submit"
            className="rounded-full bg-caravan-gold px-4 py-2 font-semibold text-caravan-black"
          >
            Apply
          </button>
        </form>
        {filterError ? (
          <p className="mt-3 text-sm text-caravan-gold">{filterError}</p>
        ) : null}
        <p className="mt-4 text-sm">
          <Link className="text-caravan-gold" href={exportHref}>
            Export this page as CSV
          </Link>{" "}
          <span className="text-caravan-muted">(the export is itself recorded)</span>
        </p>
      </Section>

      <Section eyebrow="Events" title={`${page.events.length} event(s) on this page`}>
        {page.events.length === 0 ? (
          <EmptyState
            title="No matching audit events"
            description="Nothing has been recorded for this filter, or the filter excluded everything."
          />
        ) : (
          <ul className="divide-y divide-caravan-line/60 rounded-lg border border-caravan-line">
            {page.events.map((event) => (
              <li key={event.id} className="p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm text-caravan-ink">{event.eventType}</p>
                  <p className="text-xs text-caravan-muted">
                    {new Date(event.createdAt).toLocaleString("en-GB")}
                  </p>
                </div>
                <p className="mt-1 text-xs text-caravan-muted">
                  {event.actorEmail ?? event.actorType} · {event.entityType}
                  {event.entityId ? ` · ${event.entityId.slice(0, 8)}` : ""} ·{" "}
                  {event.result}
                </p>
                {Object.keys(event.metadata).length > 0 ? (
                  <dl className="mt-2 grid gap-1 text-xs text-caravan-muted sm:grid-cols-2">
                    {Object.entries(event.metadata).map(([key, value]) => (
                      <div key={key} className="flex gap-2">
                        <dt className="text-caravan-ink">{key}:</dt>
                        <dd className="break-all">{JSON.stringify(value)}</dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {page.nextCursor ? (
          <p className="mt-6 text-sm">
            <Link
              className="text-caravan-gold"
              href={`/organisation/${organisationId}/audit?${toQuery(query, {
                before: page.nextCursor.createdAt,
                beforeId: page.nextCursor.id,
              })}`}
            >
              Older events
            </Link>
          </p>
        ) : null}
      </Section>
    </>
  );
}
