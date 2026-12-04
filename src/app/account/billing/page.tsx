import Link from "next/link";
import { redirect } from "next/navigation";

import { BillingActions } from "@/components/billing/billing-actions";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { getActor } from "@/modules/auth/actor";
import { listInvoices } from "@/modules/commercial/billing/invoices";
import { resolveBillingSubject } from "@/modules/commercial/access";
import { formatMoney } from "@/modules/commercial/money";
import {
  describeSubscription,
  listSubscriptionsForSubject,
} from "@/modules/commercial/subscriptions";
import { resolveEntitlements } from "@/modules/commercial/entitlements/service";
import { listPlanCatalogue } from "@/modules/commercial/plans/service";
import { getDatabase } from "@/modules/database/client";

export const metadata = pageMetadata({
  title: "Billing",
  description: "Your CARAVAN plan, usage and invoices.",
  path: "/account/billing",
  noindex: true,
});

export const dynamic = "force-dynamic";

export default async function BillingPage() {
  const actor = await getActor();
  if (!actor) redirect("/login?next=/account/billing");

  const db = getDatabase();
  const subject = await resolveBillingSubject(db, actor);
  const resolved = await resolveEntitlements(db, subject);
  const [subscriptions, invoices, catalogue] = await Promise.all([
    listSubscriptionsForSubject(db, subject),
    listInvoices(db, actor),
    listPlanCatalogue(db),
  ]);
  const live = resolved.subscription;
  const liveView = live ? await describeSubscription(db, live) : null;
  const planOptions = catalogue
    .filter((entry) => entry.prices.some((price) => price.status === "active"))
    .map((entry) => ({ slug: entry.plan.slug, name: entry.version.name }));

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Account"
          title="Billing and plan"
          lead="Your current plan, what it allows, and every invoice we have recorded. No live payment provider is connected."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/account", label: "Account" },
            { href: "/account/billing", label: "Billing" },
          ]}
        />
      </div>

      <Section eyebrow="Current plan" title={resolved.snapshot.plan?.name ?? "Free"}>
        <div className="grid gap-8 lg:grid-cols-[0.55fr_0.45fr]">
          <div className="space-y-4 text-sm leading-relaxed text-caravan-muted">
            {liveView ? (
              <dl className="space-y-2">
                <div className="flex justify-between gap-4">
                  <dt>Status</dt>
                  <dd className="text-caravan-ink">{liveView.status}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt>Source</dt>
                  <dd className="text-caravan-ink">{liveView.source}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt>Period ends</dt>
                  <dd className="text-caravan-ink">
                    {liveView.currentPeriodEnd?.slice(0, 10) ?? "—"}
                  </dd>
                </div>
                {liveView.pendingChange ? (
                  <div className="flex justify-between gap-4">
                    <dt>Pending change</dt>
                    <dd className="text-caravan-ink">
                      {liveView.pendingChange.planSlug ?? "plan"} on{" "}
                      {liveView.pendingChange.effectiveAt?.slice(0, 10) ?? "—"}
                    </dd>
                  </div>
                ) : null}
              </dl>
            ) : (
              <p>
                You are on the Free plan.{" "}
                <Link href="/pricing" className="text-caravan-gold no-underline">
                  Compare plans
                </Link>
                .
              </p>
            )}
            {resolved.snapshot.warnings.map((warning) => (
              <p key={warning} role="status" className="text-caravan-gold">
                {warning}
              </p>
            ))}
          </div>

          <div>
            <h2 className="text-sm font-semibold tracking-[0.12em] text-caravan-ink uppercase">
              What you can do
            </h2>
            <ul className="mt-3 space-y-2 text-sm text-caravan-muted">
              {resolved.snapshot.decisions
                .filter((decision) => decision.capability === "available")
                .map((decision) => (
                  <li key={decision.key} className="flex justify-between gap-4">
                    <span>{decision.label}</span>
                    <span className="text-caravan-ink">
                      {decision.kind === "boolean"
                        ? decision.included
                          ? "Included"
                          : "Not included"
                        : decision.limit === null
                          ? `${decision.used} used`
                          : `${decision.used} / ${decision.limit}`}
                    </span>
                  </li>
                ))}
            </ul>
          </div>
        </div>

        {live && liveView ? (
          <div className="mt-10 max-w-2xl border-t border-caravan-line pt-8">
            <BillingActions
              subscriptionId={live.id}
              cancelAtPeriodEnd={live.cancelAtPeriodEnd}
              currentPlanSlug={resolved.snapshot.plan?.slug ?? null}
              planOptions={planOptions}
            />
          </div>
        ) : null}
      </Section>

      <Section eyebrow="Invoices" title="Payment records">
        {invoices.length === 0 ? (
          <p className="text-sm text-caravan-muted">
            No invoices have been issued. Nothing has been charged.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-[var(--radius-card)] border border-caravan-line bg-caravan-charcoal [&_tbody_tr:hover]:bg-caravan-graphite/40 [&_td]:px-4 [&_td:first-child]:pl-5 [&_td:last-child]:pr-5 [&_th]:px-4 [&_th:first-child]:pl-5 [&_th:last-child]:pr-5">
            <table className="w-full text-left text-sm">
              <thead className="text-xs tracking-[0.12em] text-caravan-muted uppercase">
                <tr>
                  <th className="py-2 pr-4">Reference</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Total</th>
                  <th className="py-2 pr-4">Paid</th>
                  <th className="py-2">Issued</th>
                </tr>
              </thead>
              <tbody className="text-caravan-muted">
                {invoices.map((invoice) => (
                  <tr key={invoice.id} className="border-t border-caravan-line">
                    <td className="py-2 pr-4 text-caravan-ink">{invoice.reference}</td>
                    <td className="py-2 pr-4">{invoice.status}</td>
                    <td className="py-2 pr-4">
                      {formatMoney(invoice.totalMinor, invoice.currencyCode)}
                    </td>
                    <td className="py-2 pr-4">
                      {formatMoney(invoice.amountPaidMinor, invoice.currencyCode)}
                    </td>
                    <td className="py-2">
                      {invoice.issuedAt?.toISOString().slice(0, 10) ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-4 text-xs text-caravan-muted">
          Invoices are not tax invoices. No tax treatment has been agreed.
        </p>
      </Section>

      {subscriptions.length > 1 ? (
        <Section eyebrow="History" title="Previous subscriptions">
          <ul className="space-y-2 text-sm text-caravan-muted">
            {subscriptions
              .filter((subscription) => subscription.id !== live?.id)
              .map((subscription) => (
                <li key={subscription.id} className="flex justify-between gap-4">
                  <span>{subscription.status}</span>
                  <span>{subscription.createdAt.toISOString().slice(0, 10)}</span>
                </li>
              ))}
          </ul>
        </Section>
      ) : null}
    </>
  );
}
