import Link from "next/link";
import { redirect } from "next/navigation";

import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { getActor } from "@/modules/auth/actor";
import { listAccessibleOrganisations } from "@/modules/authz/organisation";
import { getDatabase } from "@/modules/database/client";
import { listOrganisationTypes } from "@/modules/organisations/service";

import { createOrganisationAction } from "./actions";

export const metadata = pageMetadata({
  title: "Organisations",
  description: "Manage the organisations you belong to.",
  path: "/organisation",
  noindex: true,
});

export const dynamic = "force-dynamic";

const ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  administrator: "Administrator",
  member: "Member",
  viewer: "Viewer",
};

export default async function OrganisationIndexPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await getActor();
  if (!actor) redirect("/login?next=/organisation");

  const db = getDatabase();
  const [organisations, types] = await Promise.all([
    listAccessibleOrganisations(db, actor),
    listOrganisationTypes(db),
  ]);
  const params = await searchParams;
  const notice = typeof params.notice === "string" ? params.notice : undefined;
  const error = typeof params.error === "string" ? params.error : undefined;

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Organisations"
          title="Your organisation workspaces"
          lead="Every organisation has its own members, applications, funding records and audit trail. Membership is checked on the server for every request."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/account", label: "Account" },
            { href: "/organisation", label: "Organisations" },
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

      <Section eyebrow="Membership" title="Organisations you can open">
        {organisations.length === 0 ? (
          <EmptyState
            title="You do not belong to an organisation yet"
            description="Create one below, or accept an invitation from an organisation owner."
            note="An organisation is separate from your personal profile. It can hold applications, budgets and team members."
          />
        ) : (
          <ul className="grid gap-4 md:grid-cols-2">
            {organisations.map((organisation) => (
              <li
                key={organisation.id}
                className="rounded-lg border border-caravan-line p-5"
              >
                <p className="text-sm font-medium text-caravan-ink">
                  {organisation.displayName ?? organisation.legalName}
                </p>
                <p className="mt-1 text-sm text-caravan-muted">
                  {organisation.legalName} ·{" "}
                  {ROLE_LABELS[organisation.role] ?? organisation.role}
                </p>
                <div className="mt-4 flex flex-wrap gap-4 text-sm">
                  <Link
                    className="text-caravan-gold"
                    href={`/organisation/${organisation.id}`}
                  >
                    Open workspace
                  </Link>
                  <Link
                    className="text-caravan-gold"
                    href={`/organisation/${organisation.id}/reports`}
                  >
                    Reports
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section
        eyebrow="Create"
        title="Register an organisation"
        description="Only information you provide is stored. Registration details are marked unknown until you add them, and are never displayed publicly."
      >
        <form action={createOrganisationAction} className="max-w-xl space-y-4">
          <label className="block text-sm">
            <span className="text-caravan-muted">Legal name</span>
            <input
              className="mt-1 w-full rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-caravan-ink"
              name="legalName"
              required
              maxLength={200}
            />
          </label>
          <label className="block text-sm">
            <span className="text-caravan-muted">Trading name (optional)</span>
            <input
              className="mt-1 w-full rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-caravan-ink"
              name="displayName"
              maxLength={200}
            />
          </label>
          <label className="block text-sm">
            <span className="text-caravan-muted">Organisation type</span>
            <select
              className="mt-1 w-full rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-caravan-ink"
              name="organisationTypeSlug"
              required
              defaultValue=""
            >
              <option value="" disabled>
                Choose a type
              </option>
              {types.map((type) => (
                <option key={type.slug} value={type.slug}>
                  {type.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="text-caravan-muted">Country code</span>
            <input
              className="mt-1 w-full rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-caravan-ink"
              name="countryCode"
              defaultValue="NG"
              maxLength={2}
              required
            />
          </label>
          <label className="block text-sm">
            <span className="text-caravan-muted">Website (optional)</span>
            <input
              className="mt-1 w-full rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-caravan-ink"
              name="websiteUrl"
              placeholder="https://"
            />
          </label>
          <button
            type="submit"
            className="rounded-full bg-caravan-gold px-5 py-2 text-sm font-semibold text-caravan-black hover:bg-caravan-gold-bright"
          >
            Create organisation
          </button>
        </form>
      </Section>
    </>
  );
}
