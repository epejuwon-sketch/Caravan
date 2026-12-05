import Link from "next/link";
import { redirect } from "next/navigation";

import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { AppError } from "@/lib/errors";
import { Callout } from "@/components/ui/empty-state";
import { getAdminOverview, hasAdminPermission } from "@/modules/admin/overview";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";

export const metadata = pageMetadata({
  title: "Administration",
  description: "Platform administration.",
  path: "/admin",
  noindex: true,
});

export const dynamic = "force-dynamic";

const AREAS = [
  { href: "/review", label: "Opportunity review", permission: "review_queue.read" },
  {
    href: "/admin/discovery",
    label: "Global discovery",
    permission: "source.read",
  },
  { href: "/admin/readiness", label: "Readiness claims", permission: "readiness.review" },
  {
    href: "/admin/applications",
    label: "Application review",
    permission: "application.review",
  },
  {
    href: "/admin/commercial",
    label: "Commercial administration",
    permission: "commercial.manage",
  },
  { href: "/admin/audit", label: "Audit trail", permission: "audit.read" },
  { href: "/admin/integrations", label: "Integrations", permission: "platform.operate" },
  {
    href: "/admin/intelligence",
    label: "AI intelligence",
    permission: "platform.operate",
  },
  {
    href: "/admin/organisations",
    label: "Organisation support",
    permission: "platform.operate",
  },
  {
    href: "/admin/security",
    label: "Security posture",
    permission: "security.oversight",
  },
  {
    href: "/admin/data-governance",
    label: "Data governance",
    permission: "data.governance",
  },
] as const;

export default async function AdminHomePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const actor = await getActor();
  if (!actor) redirect("/login?next=/admin");

  let overview;
  try {
    overview = await getAdminOverview(getDatabase(), actor);
  } catch (error) {
    if (error instanceof AppError && error.code === "FORBIDDEN") {
      redirect("/account?error=Administrative%20access%20required.");
    }
    throw error;
  }

  const counts = overview.counts;
  const { error } = await searchParams;

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Administration"
          title="Platform overview"
          lead="Each area below is gated by its own permission. A grant for one area does not open the others."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/account", label: "Account" },
            { href: "/admin", label: "Administration" },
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

      <Section eyebrow="Stored records" title="Current counts">
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ["Accounts", counts.users],
            ["Organisations", counts.organisations],
            ["Published opportunities", counts.publishedOpportunities],
            ["Opportunities in review", counts.opportunitiesInReview],
            ["Applications in review", counts.applicationsInReview],
            ["Readiness claims pending", counts.readinessClaimsPending],
            ["Active reviewers", counts.activeReviewers],
            ["Active organisation subscriptions", counts.activeSubscriptions],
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
          Every figure is a count over stored rows. No revenue, success rate or impact
          figure is calculated here.
        </p>
      </Section>

      <Section eyebrow="Areas" title="What you can open">
        <ul className="grid gap-3 sm:grid-cols-2">
          {AREAS.filter((area) =>
            hasAdminPermission(overview.permissions, area.permission),
          ).map((area) => (
            <li key={area.href} className="rounded-lg border border-caravan-line p-4">
              <Link className="text-sm text-caravan-gold" href={area.href}>
                {area.label}
              </Link>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-xs text-caravan-muted">
          Areas not listed are not granted to this account.
        </p>
      </Section>
    </>
  );
}
