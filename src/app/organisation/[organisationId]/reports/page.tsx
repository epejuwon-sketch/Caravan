import { notFound, redirect } from "next/navigation";

import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { AppError } from "@/lib/errors";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";
import { getOrganisationReport } from "@/modules/organisations/service";

export const metadata = pageMetadata({
  title: "Organisation reports",
  description: "Application and funding records for this organisation.",
  path: "/organisation",
  noindex: true,
});

export const dynamic = "force-dynamic";

function money(minor: number, currency: string): string {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
  }).format(minor / 100);
}

export default async function OrganisationReportsPage({
  params,
}: {
  params: Promise<{ organisationId: string }>;
}) {
  const actor = await getActor();
  const { organisationId } = await params;
  if (!actor) redirect(`/login?next=/organisation/${organisationId}/reports`);

  const db = getDatabase();
  let report;
  try {
    report = await getOrganisationReport(db, actor, organisationId);
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND") notFound();
    if (error instanceof AppError && error.code === "FORBIDDEN") {
      redirect(
        `/organisation/${organisationId}?error=Reports%20require%20a%20different%20role.`,
      );
    }
    throw error;
  }

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Organisation"
          title="Reports"
          lead="Every figure is derived from stored records. Requested, offered, awarded and received amounts are never combined."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/organisation", label: "Organisations" },
            { href: `/organisation/${organisationId}`, label: "Workspace" },
            { href: `/organisation/${organisationId}/reports`, label: "Reports" },
          ]}
        />
      </div>

      <Section eyebrow="Applications" title="Pipeline">
        {report.applications.total === 0 ? (
          <EmptyState
            title="No applications recorded"
            description="Create an application against an opportunity to start a pipeline."
          />
        ) : (
          <>
            <p className="text-sm text-caravan-muted">
              {report.applications.total} application
              {report.applications.total === 1 ? "" : "s"} recorded.
            </p>
            <ul className="mt-4 flex flex-wrap gap-3">
              {report.applications.byStatus.map((row) => (
                <li
                  key={row.status}
                  className="rounded-lg border border-caravan-line px-4 py-2 text-sm"
                >
                  <span className="text-caravan-gold">{row.count}</span>{" "}
                  <span className="text-caravan-muted">
                    {row.status.replace(/_/g, " ")}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="mt-6 text-sm text-caravan-muted">
          Open tasks: {report.tasks.open} · Completed tasks: {report.tasks.done}
        </p>
      </Section>

      <Section eyebrow="Funding" title="Funding records">
        {!report.financialsVisible ? (
          <p className="text-sm text-caravan-muted">
            Financial figures require billing permission. Ask an owner or administrator if
            you need them.
          </p>
        ) : !report.finances || report.finances.length === 0 ? (
          <EmptyState
            title="No funding records"
            description="Requested amounts, offers, awards and disbursements appear here once they are recorded."
            note="An opportunity is not a funding award. Nothing here counts as secured funding until an award and a confirmed disbursement exist."
          />
        ) : (
          <div className="space-y-6">
            {report.finances.map((row) => (
              <div
                key={row.currencyCode}
                className="rounded-lg border border-caravan-line p-4"
              >
                <p className="text-sm font-medium text-caravan-ink">{row.currencyCode}</p>
                <dl className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <dt className="text-xs text-caravan-muted uppercase">Requested</dt>
                    <dd className="text-sm text-caravan-ink">
                      {money(row.requestedMinor, row.currencyCode)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-caravan-muted uppercase">Offered</dt>
                    <dd className="text-sm text-caravan-ink">
                      {money(row.offeredMinor, row.currencyCode)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-caravan-muted uppercase">
                      Accepted award
                    </dt>
                    <dd className="text-sm text-caravan-ink">
                      {money(row.acceptedMinor, row.currencyCode)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-caravan-muted uppercase">Declined</dt>
                    <dd className="text-sm text-caravan-ink">
                      {money(row.declinedMinor, row.currencyCode)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-caravan-muted uppercase">Planned</dt>
                    <dd className="text-sm text-caravan-ink">
                      {money(row.plannedMinor, row.currencyCode)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-caravan-muted uppercase">Confirmed</dt>
                    <dd className="text-sm text-caravan-ink">
                      {money(row.confirmedMinor, row.currencyCode)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-caravan-muted uppercase">Received</dt>
                    <dd className="text-sm text-caravan-ink">
                      {money(row.receivedMinor, row.currencyCode)}
                    </dd>
                  </div>
                </dl>
              </div>
            ))}
          </div>
        )}
        <ul className="mt-6 space-y-1 text-xs text-caravan-muted">
          {report.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      </Section>
    </>
  );
}
