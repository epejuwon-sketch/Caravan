import Link from "next/link";
import { redirect } from "next/navigation";

import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { AppError } from "@/lib/errors";
import { listOrganisationsForSupport } from "@/modules/admin/overview";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";

export const metadata = pageMetadata({
  title: "Organisation support",
  description: "Read-only organisation list for support.",
  path: "/admin/organisations",
  noindex: true,
});

export const dynamic = "force-dynamic";

export default async function AdminOrganisationsPage() {
  const actor = await getActor();
  if (!actor) redirect("/login?next=/admin/organisations");

  let organisations;
  try {
    organisations = await listOrganisationsForSupport(getDatabase(), actor);
  } catch (error) {
    if (error instanceof AppError && error.code === "FORBIDDEN") {
      redirect("/admin?error=Organisation%20support%20requires%20platform%20operation.");
    }
    throw error;
  }

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Administration"
          title="Organisation support"
          lead="A read-only view for answering membership questions. Registration identifiers and member personal details are not selected."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/admin", label: "Administration" },
            { href: "/admin/organisations", label: "Organisation support" },
          ]}
        />
      </div>

      <Section eyebrow="Records" title={`${organisations.length} organisation(s)`}>
        {organisations.length === 0 ? (
          <EmptyState
            title="No organisations yet"
            description="Organisations appear here after an account creates one."
          />
        ) : (
          <div className="overflow-x-auto rounded-[var(--radius-card)] border border-caravan-line bg-caravan-charcoal [&_tbody_tr:hover]:bg-caravan-graphite/40 [&_td]:px-4 [&_td:first-child]:pl-5 [&_td:last-child]:pr-5 [&_th]:px-4 [&_th:first-child]:pl-5 [&_th:last-child]:pr-5">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="text-xs tracking-[0.12em] text-caravan-muted uppercase">
                <tr>
                  <th className="py-2 pr-4">Organisation</th>
                  <th className="py-2 pr-4">Type</th>
                  <th className="py-2 pr-4">Country</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Active members</th>
                  <th className="py-2">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-caravan-line/60">
                {organisations.map((organisation) => (
                  <tr key={organisation.id}>
                    <td className="py-3 pr-4 text-caravan-ink">
                      {organisation.displayName || organisation.legalName}
                    </td>
                    <td className="py-3 pr-4 text-caravan-muted">
                      {organisation.typeName}
                    </td>
                    <td className="py-3 pr-4 text-caravan-muted">
                      {organisation.countryCode}
                    </td>
                    <td className="py-3 pr-4 text-caravan-muted">
                      {organisation.status}
                    </td>
                    <td className="py-3 pr-4 text-caravan-muted">
                      {organisation.activeMembers}
                    </td>
                    <td className="py-3 text-caravan-muted">
                      {new Date(organisation.createdAt).toLocaleDateString("en-GB")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-4 text-xs text-caravan-muted">
          Support does not change organisation membership here.{" "}
          <Link className="text-caravan-gold" href="/admin/audit">
            Audit trail
          </Link>{" "}
          records every membership change.
        </p>
      </Section>
    </>
  );
}
