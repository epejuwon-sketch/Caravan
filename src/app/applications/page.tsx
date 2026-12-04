import Link from "next/link";
import { redirect } from "next/navigation";

import { PageHeader } from "@/components/ui/page-header";
import { Card, Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { getActor } from "@/modules/auth/actor";
import {
  listApplications,
  type ApplicationSummary,
} from "@/modules/applications/service";
import { label } from "@/modules/applications/lifecycle";
import { listAccessibleOrganisations } from "@/modules/authz/organisation";
import { getDatabase } from "@/modules/database/client";

export const dynamic = "force-dynamic";

export const metadata = pageMetadata({
  title: "Your applications",
  description: "Track the funding applications you have started, submitted and recorded.",
  path: "/applications",
  noindex: true,
});

function ApplicationRow({ application }: { readonly application: ApplicationSummary }) {
  return (
    <li className="rounded-[var(--radius-card)] border border-caravan-line bg-caravan-charcoal p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Link
          href={`/applications/${application.id}`}
          className="text-base font-semibold text-caravan-ink underline-offset-4 hover:underline"
        >
          {application.opportunity.title}
        </Link>
        <span className="font-mono text-xs tracking-wide text-caravan-muted">
          {label(application.status)}
        </span>
      </div>
      <p className="mt-1 text-sm text-caravan-muted">
        {application.opportunity.providerName}
        {application.opportunity.closesAt
          ? ` · closes ${application.opportunity.closesAt.toISOString().slice(0, 10)}`
          : application.opportunity.rollingDeadline
            ? " · rolling deadline"
            : ""}
        {application.reference ? ` · reference ${application.reference}` : ""}
      </p>
    </li>
  );
}

export default async function ApplicationsPage() {
  const actor = await getActor();
  if (!actor) redirect("/login?next=/applications");

  const db = getDatabase();
  const organisations = await listAccessibleOrganisations(db, actor);
  const own = await listApplications(db, actor);
  const organisationApplications = await Promise.all(
    organisations.map(async (organisation) => ({
      organisation,
      applications: await listApplications(db, actor, {
        organisationId: organisation.id,
      }),
    })),
  );

  const total =
    own.length +
    organisationApplications.reduce((sum, group) => sum + group.applications.length, 0);

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Applications"
          title="Your funding applications"
          lead="Everything you have started, submitted or been told about, kept in one place. CARAVAN never submits to a funder for you."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/account", label: "Account" },
            { href: "/applications", label: "Applications" },
          ]}
        />
      </div>

      <Section eyebrow="Personal" title="Your own applications">
        {own.length === 0 ? (
          <Card>
            <p className="text-sm text-caravan-muted">
              You have not started an application yet. Find an opportunity and choose
              &ldquo;Start an application&rdquo; to begin.
            </p>
            <p className="mt-3 text-sm">
              <Link href="/opportunities" className="text-caravan-gold-bright underline">
                Browse opportunities
              </Link>
            </p>
          </Card>
        ) : (
          <ul className="space-y-4">
            {own.map((application) => (
              <ApplicationRow key={application.id} application={application} />
            ))}
          </ul>
        )}
      </Section>

      {organisationApplications.map(({ organisation, applications }) => (
        <Section
          key={organisation.id}
          eyebrow="Organisation"
          title={organisation.displayName ?? organisation.legalName}
        >
          {applications.length === 0 ? (
            <p className="text-sm text-caravan-muted">
              No applications recorded for this organisation.
            </p>
          ) : (
            <ul className="space-y-4">
              {applications.map((application) => (
                <ApplicationRow key={application.id} application={application} />
              ))}
            </ul>
          )}
        </Section>
      ))}

      <div className="mx-auto w-full max-w-6xl px-6 py-10">
        <p className="text-sm text-caravan-muted">
          {total} application{total === 1 ? "" : "s"} recorded across your account and
          organisations.
        </p>
      </div>
    </>
  );
}
