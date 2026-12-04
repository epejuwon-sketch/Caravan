import { notFound, redirect } from "next/navigation";

import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { AppError } from "@/lib/errors";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";
import {
  getOrganisationOverview,
  listOrganisationTypes,
} from "@/modules/organisations/service";

import { updateOrganisationAction } from "../../actions";

export const metadata = pageMetadata({
  title: "Organisation settings",
  description: "Organisation profile and registration information.",
  path: "/organisation",
  noindex: true,
});

export const dynamic = "force-dynamic";

const REGISTRATION_STATUSES = [
  "unknown",
  "unregistered",
  "pending",
  "registered",
  "verified",
] as const;

export default async function OrganisationSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ organisationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await getActor();
  const { organisationId } = await params;
  if (!actor) redirect(`/login?next=/organisation/${organisationId}/settings`);

  const db = getDatabase();
  let overview;
  try {
    overview = await getOrganisationOverview(db, actor, organisationId);
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND") notFound();
    throw error;
  }
  const types = await listOrganisationTypes(db);
  const query = await searchParams;
  const notice = typeof query.notice === "string" ? query.notice : undefined;
  const error = typeof query.error === "string" ? query.error : undefined;
  const organisation = overview.organisation;

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Organisation"
          title="Settings"
          lead="Registration information is optional and never displayed publicly. Leave it blank rather than guessing."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/organisation", label: "Organisations" },
            { href: `/organisation/${organisationId}`, label: organisation.displayName },
            { href: `/organisation/${organisationId}/settings`, label: "Settings" },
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

      <Section eyebrow="Profile" title="Organisation details">
        {overview.can.edit ? (
          <form action={updateOrganisationAction} className="max-w-2xl space-y-4">
            <input type="hidden" name="organisationId" value={organisationId} />
            <label className="block text-sm">
              <span className="text-caravan-muted">Legal name</span>
              <input
                className="mt-1 w-full rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-caravan-ink"
                name="legalName"
                defaultValue={organisation.legalName}
                required
                maxLength={200}
              />
            </label>
            <label className="block text-sm">
              <span className="text-caravan-muted">Trading name</span>
              <input
                className="mt-1 w-full rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-caravan-ink"
                name="displayName"
                defaultValue={organisation.displayName}
                required
                maxLength={200}
              />
            </label>
            <label className="block text-sm">
              <span className="text-caravan-muted">Organisation type</span>
              <select
                className="mt-1 w-full rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-caravan-ink"
                name="organisationTypeSlug"
                defaultValue={organisation.organisationTypeSlug}
              >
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
                defaultValue={organisation.countryCode}
                maxLength={2}
                required
              />
            </label>
            <label className="block text-sm">
              <span className="text-caravan-muted">Website</span>
              <input
                className="mt-1 w-full rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-caravan-ink"
                name="websiteUrl"
                defaultValue={organisation.websiteUrl ?? ""}
                placeholder="https://"
              />
            </label>
            <label className="block text-sm">
              <span className="text-caravan-muted">Registration status</span>
              <select
                className="mt-1 w-full rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-caravan-ink"
                name="registrationStatus"
                defaultValue={organisation.registrationStatus}
              >
                {REGISTRATION_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {status}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              <span className="text-caravan-muted">
                Registration identifier (private)
              </span>
              <input
                className="mt-1 w-full rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-caravan-ink"
                name="registrationIdentifier"
                defaultValue={organisation.registrationIdentifier ?? ""}
                maxLength={120}
              />
            </label>
            <label className="block text-sm">
              <span className="text-caravan-muted">Description</span>
              <textarea
                className="mt-1 min-h-24 w-full rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-caravan-ink"
                name="description"
                defaultValue={organisation.description ?? ""}
                maxLength={4000}
              />
            </label>
            <button
              type="submit"
              className="rounded-full bg-caravan-gold px-5 py-2 text-sm font-semibold text-caravan-black hover:bg-caravan-gold-bright"
            >
              Save changes
            </button>
          </form>
        ) : (
          <p className="text-sm text-caravan-muted">
            Your role can view this organisation but not change its settings.
          </p>
        )}
      </Section>

      <Section eyebrow="Status" title="What CARAVAN has verified">
        <dl className="max-w-2xl space-y-3 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-caravan-muted">Registration status</dt>
            <dd className="text-caravan-ink">{organisation.registrationStatus}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-caravan-muted">Organisation status</dt>
            <dd className="text-caravan-ink">{organisation.status}</dd>
          </div>
        </dl>
        <p className="mt-4 max-w-2xl text-sm text-caravan-muted">
          A status of “unknown” means CARAVAN holds no verified registration information.
          CARAVAN does not verify registration numbers against a registry in this build.
        </p>
      </Section>
    </>
  );
}
