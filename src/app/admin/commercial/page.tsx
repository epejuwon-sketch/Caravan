import Link from "next/link";
import { redirect } from "next/navigation";

import { AdminPriceActions } from "@/components/billing/admin-price-actions";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { getActor } from "@/modules/auth/actor";
import { requireCommercialManager } from "@/modules/commercial/access";
import { formatMoney } from "@/modules/commercial/money";
import { listPlanCatalogue } from "@/modules/commercial/plans/service";
import { listPricesPendingApproval } from "@/modules/commercial/pricing";
import { providerConfiguration } from "@/modules/commercial/providers";
import { getDatabase } from "@/modules/database/client";

export const metadata = pageMetadata({
  title: "Commercial administration",
  description: "Plans, prices, approvals and payment provider status.",
  path: "/admin/commercial",
  noindex: true,
});

export const dynamic = "force-dynamic";

export default async function CommercialAdminPage() {
  const actor = await getActor();
  if (!actor) redirect("/login?next=/admin/commercial");

  const db = getDatabase();
  try {
    await requireCommercialManager(db, actor);
  } catch {
    redirect("/account");
  }

  const [catalogue, pending] = await Promise.all([
    listPlanCatalogue(db),
    listPricesPendingApproval(db),
  ]);
  const providers = providerConfiguration();
  const versionNames = new Map(
    catalogue.map((entry) => [entry.version.id, entry.version.name] as const),
  );

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Administration"
          title="Commercial controls"
          lead="Prices move through draft, submission, approval and activation. Approval is separation of duties: a price must be approved by someone other than the person who submitted it."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/account", label: "Account" },
            { href: "/admin/commercial", label: "Commercial" },
          ]}
        />
      </div>

      <Section eyebrow="Payment providers" title="Configuration status">
        <div className="grid gap-4 md:grid-cols-2">
          {providers.map((provider) => (
            <div
              key={provider.provider}
              className="rounded-lg border border-caravan-line p-4"
            >
              <p className="text-sm font-medium text-caravan-ink capitalize">
                {provider.provider}
              </p>
              <dl className="mt-2 space-y-1 text-sm text-caravan-muted">
                <div className="flex justify-between gap-4">
                  <dt>Mode</dt>
                  <dd className="text-caravan-ink">{provider.mode}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt>Keys configured</dt>
                  <dd className="text-caravan-ink">
                    {provider.configured ? "Yes" : "No"}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt>Webhook secret</dt>
                  <dd className="text-caravan-ink">
                    {provider.webhookConfigured ? "Yes" : "No"}
                  </dd>
                </div>
              </dl>
            </div>
          ))}
        </div>
        <p className="mt-4 text-sm text-caravan-muted">
          Live billing is not implemented. Checkout refuses any key that is not a test
          key.
        </p>
      </Section>

      <Section eyebrow="Approvals" title="Prices awaiting approval">
        {pending.length === 0 ? (
          <p className="text-sm text-caravan-muted">Nothing is awaiting approval.</p>
        ) : (
          <ul className="space-y-4">
            {pending.map((price) => (
              <li key={price.id} className="rounded-lg border border-caravan-line p-4">
                <p className="text-sm text-caravan-ink">
                  {versionNames.get(price.planVersionId) ?? "Plan"} —{" "}
                  {formatMoney(price.amountMinor, price.currencyCode)} / {price.interval}{" "}
                  ({price.marketCode})
                </p>
                <AdminPriceActions priceId={price.id} status={price.status} />
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section eyebrow="Catalogue" title="Plan status">
        <div className="overflow-x-auto rounded-[var(--radius-card)] border border-caravan-line bg-caravan-charcoal [&_tbody_tr:hover]:bg-caravan-graphite/40 [&_td]:px-4 [&_td:first-child]:pl-5 [&_td:last-child]:pr-5 [&_th]:px-4 [&_th:first-child]:pl-5 [&_th:last-child]:pr-5">
          <table className="w-full text-left text-sm">
            <thead className="text-xs tracking-[0.12em] text-caravan-muted uppercase">
              <tr>
                <th className="py-2 pr-4">Plan</th>
                <th className="py-2 pr-4">Plan status</th>
                <th className="py-2 pr-4">Prices</th>
                <th className="py-2">Action</th>
              </tr>
            </thead>
            <tbody className="text-caravan-muted">
              {catalogue.map((entry) => (
                <tr key={entry.plan.id} className="border-t border-caravan-line">
                  <td className="py-2 pr-4 text-caravan-ink">{entry.version.name}</td>
                  <td className="py-2 pr-4">{entry.plan.status}</td>
                  <td className="py-2 pr-4">
                    {entry.prices.length === 0
                      ? "None"
                      : entry.prices
                          .map((price) => `${price.status}:${price.currencyCode}`)
                          .join(", ")}
                  </td>
                  <td className="py-2">
                    {entry.prices.length === 0 ? (
                      <span className="text-xs">Free plan, no price needed</span>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {entry.prices
                          .filter((price) => price.status !== "retired")
                          .map((price) => (
                            <div key={price.id} className="text-xs">
                              {price.currencyCode}/{price.interval}: {price.status}
                              <AdminPriceActions
                                priceId={price.id}
                                status={price.status}
                              />
                            </div>
                          ))}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-4 text-xs text-caravan-muted">
          <Link href="/pricing" className="text-caravan-gold no-underline">
            View the public pricing page
          </Link>{" "}
          to see what a customer sees.
        </p>
      </Section>
    </>
  );
}
