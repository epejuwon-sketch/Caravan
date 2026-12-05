import Link from "next/link";
import { redirect } from "next/navigation";

import { AccountPanel } from "@/components/auth/account-panel";
import { Callout } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { getAccountOverview } from "@/modules/accounts/service";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";
import { getReviewerAccess } from "@/modules/review/authorisation";

export const metadata = pageMetadata({
  title: "Your account",
  description: "Manage your CARAVAN account, profile and session.",
  path: "/account",
  noindex: true,
});

export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const actor = await getActor();
  if (!actor) redirect("/login?next=/account");

  const db = getDatabase();
  const overview = await getAccountOverview(db, actor);
  const reviewer = await getReviewerAccess(db, actor);
  const { error } = await searchParams;

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Account"
          title={overview.user.displayName ?? "Your account"}
          lead={`Signed in as ${overview.user.email}.`}
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/account", label: "Account" },
          ]}
        />
      </div>

      {error ? (
        <div className="mx-auto w-full max-w-6xl px-6 pt-8">
          <Callout tone="warning" title="That area did not open">
            {error}
          </Callout>
        </div>
      ) : null}

      <Section eyebrow="Profile" title="Your details">
        <div className="grid gap-10 lg:grid-cols-[0.55fr_0.45fr]">
          <div className="max-w-md">
            <AccountPanel
              profile={{
                displayName: overview.user.displayName,
                preferredLocale: overview.user.preferredLocale,
                preferredCountryCode: overview.user.preferredCountryCode,
                timezone: overview.user.timezone,
              }}
            />
          </div>

          <aside className="space-y-6 text-sm leading-relaxed text-caravan-muted">
            <div>
              <h2 className="text-sm font-semibold tracking-[0.12em] text-caravan-ink uppercase">
                Account status
              </h2>
              <dl className="mt-3 space-y-2">
                <div className="flex justify-between gap-4">
                  <dt>Email verified</dt>
                  <dd className="text-caravan-ink">
                    {overview.user.emailVerified ? "Yes" : "No"}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt>Status</dt>
                  <dd className="text-caravan-ink">{overview.user.status}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt>Member since</dt>
                  <dd className="text-caravan-ink">
                    {new Date(overview.user.createdAt).toLocaleDateString("en-GB", {
                      year: "numeric",
                      month: "long",
                      day: "numeric",
                    })}
                  </dd>
                </div>
              </dl>
            </div>

            <div>
              <h2 className="text-sm font-semibold tracking-[0.12em] text-caravan-ink uppercase">
                Activity
              </h2>
              <p className="mt-3">
                {overview.counts.documents} document
                {overview.counts.documents === 1 ? "" : "s"} and{" "}
                {overview.counts.applications} application
                {overview.counts.applications === 1 ? "" : "s"} on this account.
              </p>
              <p className="mt-2">
                <Link href="/applications" className="text-caravan-gold underline">
                  Open your applications
                </Link>{" "}
                to prepare, record and track each one.
              </p>
            </div>

            <div>
              <h2 className="text-sm font-semibold tracking-[0.12em] text-caravan-ink uppercase">
                Organisations
              </h2>
              {overview.organisations.length === 0 ? (
                <p className="mt-3">
                  No organisation memberships yet. Organisation access is managed by
                  owners and administrators.
                </p>
              ) : (
                <ul className="mt-3 space-y-2">
                  {overview.organisations.map((organisation) => (
                    <li key={organisation.id} className="flex justify-between gap-4">
                      <span className="text-caravan-ink">
                        {organisation.displayName ?? organisation.legalName}
                      </span>
                      <span>{organisation.role}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3">
                <Link href="/account/privacy" className="text-caravan-gold underline">
                  Export or erase your data
                </Link>
              </p>
              <p className="mt-3">
                <Link href="/organisation" className="text-caravan-gold underline">
                  Manage your organisations
                </Link>
              </p>
              {reviewer && reviewer.status === "active" ? (
                <p className="mt-2">
                  <Link href="/admin" className="text-caravan-gold underline">
                    Open administration
                  </Link>
                </p>
              ) : null}
            </div>

            <p>
              <Link href="/opportunities" className="text-caravan-gold underline">
                Browse opportunities
              </Link>
            </p>
          </aside>
        </div>
      </Section>
    </>
  );
}
