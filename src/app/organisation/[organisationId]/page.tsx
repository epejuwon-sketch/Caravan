import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { AppError } from "@/lib/errors";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";
import {
  getOrganisationOverview,
  listOrganisationApplications,
} from "@/modules/organisations/service";

export const metadata = pageMetadata({
  title: "Organisation workspace",
  description: "Organisation overview.",
  path: "/organisation",
  noindex: true,
});

export const dynamic = "force-dynamic";

export default async function OrganisationOverviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ organisationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await getActor();
  const { organisationId } = await params;
  if (!actor) redirect(`/login?next=/organisation/${organisationId}`);

  const db = getDatabase();
  let overview;
  try {
    overview = await getOrganisationOverview(db, actor, organisationId);
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND") notFound();
    throw error;
  }
  const applications = await listOrganisationApplications(db, actor, organisationId);
  const query = await searchParams;
  const notice = typeof query.notice === "string" ? query.notice : undefined;

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow={`Organisation · ${overview.role}`}
          title={overview.organisation.displayName}
          lead={`${overview.organisation.legalName} · ${overview.organisation.organisationTypeName} · ${overview.organisation.countryCode}`}
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/organisation", label: "Organisations" },
            {
              href: `/organisation/${organisationId}`,
              label: overview.organisation.displayName,
            },
          ]}
        />
      </div>

      {notice ? (
        <p className="mx-auto mt-6 w-full max-w-6xl px-6 text-sm text-caravan-ink">
          {notice}
        </p>
      ) : null}

      <Section eyebrow="Workspace" title="At a glance">
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ["Active members", overview.counts.activeMembers],
            ["Pending invitations", overview.counts.pendingInvitations],
            ["Applications", overview.counts.applications],
            ["Open tasks", overview.counts.openTasks],
          ].map(([label, value]) => (
            <div
              key={String(label)}
              className="rounded-lg border border-caravan-line p-4"
            >
              <dt className="text-xs tracking-[0.12em] text-caravan-muted uppercase">
                {label}
              </dt>
              <dd className="mt-2 text-2xl font-semibold text-caravan-ink">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-sm text-caravan-muted">
          These counts come from stored records only. No funding total is shown because
          requested, awarded and received money are separate figures.
        </p>
        <nav className="mt-6 flex flex-wrap gap-4 text-sm">
          {overview.can.manageMembers ? (
            <Link
              className="text-caravan-gold"
              href={`/organisation/${organisationId}/members`}
            >
              Members and invitations
            </Link>
          ) : null}
          {overview.can.edit ? (
            <Link
              className="text-caravan-gold"
              href={`/organisation/${organisationId}/settings`}
            >
              Organisation settings
            </Link>
          ) : null}
          {overview.can.viewReports ? (
            <Link
              className="text-caravan-gold"
              href={`/organisation/${organisationId}/reports`}
            >
              Reports
            </Link>
          ) : null}
          {overview.can.viewAudit ? (
            <Link
              className="text-caravan-gold"
              href={`/organisation/${organisationId}/audit`}
            >
              Audit history
            </Link>
          ) : null}
          {overview.can.viewBilling ? (
            <Link className="text-caravan-gold" href="/account/billing">
              Billing
            </Link>
          ) : null}
        </nav>
      </Section>

      <Section eyebrow="Applications" title="Applications owned by this organisation">
        {applications.length === 0 ? (
          <EmptyState
            title="No organisation applications yet"
            description="Applications created against this organisation will appear here."
            note="An application is only shown to people with permission to view the organisation."
          />
        ) : (
          <ul className="divide-y divide-caravan-line/60 rounded-lg border border-caravan-line">
            {applications.map((application) => (
              <li
                key={application.id}
                className="flex flex-wrap justify-between gap-3 p-4"
              >
                <div>
                  <p className="text-sm text-caravan-ink">
                    {application.opportunityTitle ?? "Opportunity unavailable"}
                  </p>
                  <p className="text-xs text-caravan-muted">
                    {application.reference ? `Ref ${application.reference} · ` : ""}
                    Updated {new Date(application.updatedAt).toLocaleDateString("en-GB")}
                  </p>
                </div>
                <span className="text-xs tracking-[0.12em] text-caravan-gold uppercase">
                  {application.status.replace(/_/g, " ")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
