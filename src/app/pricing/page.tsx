import Link from "next/link";

import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { PLANNED_ENTITLEMENTS } from "@/modules/commercial/entitlements/catalog";
import { formatMoney } from "@/modules/commercial/money";
import {
  listPlanCatalogue,
  type PlanWithCommercialDetail,
} from "@/modules/commercial/plans/service";
import { getDatabase } from "@/modules/database/client";

export const metadata = pageMetadata({
  title: "Plans and pricing",
  description:
    "CARAVAN plans, what each includes, and which prices are on sale. Proposed prices are labelled and cannot be purchased until approved.",
  path: "/pricing",
});

export const dynamic = "force-dynamic";

export default async function PricingPage() {
  let catalogue: PlanWithCommercialDetail[] = [];
  let unavailable = false;
  try {
    catalogue = await listPlanCatalogue(getDatabase());
  } catch {
    unavailable = true;
  }

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Pricing"
          title="Plans that match what you actually need to do"
          lead="The catalogue is free. Paid plans add workspaces, team seats and organisation administration. A plan is only for sale once its price has been approved by two people and switched on."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/pricing", label: "Pricing" },
          ]}
        />
      </div>

      <Section
        eyebrow="Plans"
        title="Six plans, from Free to Institutional"
        description="Figures marked as proposals come from our pricing strategy. They are not offers and cannot be bought yet."
      >
        {unavailable ? (
          <p className="text-sm text-caravan-muted">
            The plan catalogue is temporarily unavailable. Please try again shortly.
          </p>
        ) : (
          <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
            {catalogue.map((entry) => (
              <article
                key={entry.plan.id}
                className="flex flex-col justify-between rounded-[var(--radius-card)] border border-caravan-line bg-caravan-charcoal p-6 transition-colors hover:border-caravan-gold/40 sm:p-7"
              >
                <div>
                  <div className="flex items-baseline justify-between gap-4">
                    <h2 className="text-xl font-semibold text-caravan-ink">
                      {entry.version.name}
                    </h2>
                    <span className="text-xs tracking-[0.12em] text-caravan-muted uppercase">
                      {entry.plan.category}
                    </span>
                  </div>
                  <p className="mt-3 text-sm leading-relaxed text-caravan-muted">
                    {entry.version.publicDescription}
                  </p>

                  <div className="mt-5 space-y-2">
                    {entry.prices.length === 0 ? (
                      <p className="text-3xl font-semibold text-caravan-gold-bright">
                        Free
                      </p>
                    ) : (
                      entry.prices.map((price) => (
                        <div
                          key={price.id}
                          className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm"
                        >
                          <span className="text-xl font-semibold text-caravan-gold-bright">
                            {formatMoney(price.amountMinor, price.currencyCode)}
                            <span className="text-caravan-muted">
                              {" "}
                              / {price.interval === "monthly" ? "month" : "year"}
                            </span>
                          </span>
                          <span
                            className={
                              price.status === "active"
                                ? "text-xs font-medium text-caravan-gold"
                                : "text-xs text-caravan-muted"
                            }
                          >
                            {price.status === "active"
                              ? "On sale"
                              : price.status === "pending_approval"
                                ? "Awaiting approval"
                                : price.status === "approved"
                                  ? "Approved, not live"
                                  : price.status === "retired"
                                    ? "Retired"
                                    : "Proposed"}
                          </span>
                        </div>
                      ))
                    )}
                  </div>

                  <ul className="mt-5 space-y-2 text-sm text-caravan-muted">
                    {entry.entitlements.map((row) => {
                      const label = row.featureKey.replace(/[._]/g, " ");
                      return (
                        <li key={row.id}>
                          <span className="text-caravan-ink">{label}</span>
                          {row.limitValue === null
                            ? " — no limit"
                            : ` — up to ${row.limitValue}`}
                        </li>
                      );
                    })}
                    {entry.version.seatsIncluded > 0 ? (
                      <li>
                        <span className="text-caravan-ink">Seats</span> —{" "}
                        {entry.version.seatsIncluded} included
                      </li>
                    ) : null}
                  </ul>
                </div>

                <div className="mt-6">
                  {entry.plan.slug === "free" ? (
                    <Link
                      href="/register"
                      className="inline-flex text-sm font-medium text-caravan-gold no-underline"
                    >
                      Create a free account
                    </Link>
                  ) : entry.prices.some((price) => price.status === "active") ? (
                    <Link
                      href={`/account/billing?plan=${entry.plan.slug}`}
                      className="inline-flex text-sm font-medium text-caravan-gold no-underline"
                    >
                      Choose {entry.version.name}
                    </Link>
                  ) : (
                    <span className="text-sm text-caravan-muted">
                      Not on sale yet.{" "}
                      {entry.plan.slug === "institutional"
                        ? "Contact us to discuss a contract."
                        : "Join the waitlist by creating an account."}
                    </span>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </Section>

      <Section
        eyebrow="Roadmap"
        title="Positioned but not built"
        description="These features appear in our plans but do not work yet. We list them here so nobody pays for something that does not exist."
      >
        <ul className="grid gap-3 md:grid-cols-2">
          {PLANNED_ENTITLEMENTS.map((definition) => (
            <li
              key={definition.key}
              className="rounded-lg border border-caravan-line p-4"
            >
              <p className="text-sm font-medium text-caravan-ink">{definition.label}</p>
              <p className="mt-1 text-sm text-caravan-muted">{definition.description}</p>
            </li>
          ))}
        </ul>
      </Section>

      <Section eyebrow="Billing" title="How payment will work">
        <div className="max-w-3xl space-y-4 text-sm leading-relaxed text-caravan-muted">
          <p>
            Card and transfer payments will run through Paystack and Flutterwave. Both
            integrations are built in test mode only. No live charge can be started from
            this platform, and no payment provider is configured in this environment.
          </p>
          <p>
            A subscription becomes active only when a verified payment event confirms the
            amount and currency that were agreed. An invoice is a request for payment, not
            proof that money moved.
          </p>
          <p>
            Questions about a plan?{" "}
            <Link href="/contact" className="text-caravan-gold no-underline">
              Contact us
            </Link>
            .
          </p>
        </div>
      </Section>
    </>
  );
}
