'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { formatMinorUnits } from '@/lib/money';

export type PricingPlan = {
  code: string;
  name: string;
  description: string | null;
  features: string[];
  monthlyPriceMinor: number | null;
  yearlyPriceMinor: number | null;
  currencyCode: string | null;
  annualSavingMinor: number | null;
  requiresOrganisation: boolean;
  /** Advertised in the plan's scope but not built yet. Shown, and labelled. */
  planned?: string[];
};

type Interval = 'month' | 'year';

/**
 * The chosen plan and interval travel to the billing area in the URL. The
 * review page re-reads the price from the catalogue, so a hand-edited link
 * cannot change what is charged.
 */
function upgradeHref(code: string, interval: Interval): string {
  return `/billing/upgrade?plan=${encodeURIComponent(code)}&interval=${interval}`;
}

function priceLine(plan: PricingPlan, interval: Interval): { amount: string; period: string } {
  const minor = interval === 'month' ? plan.monthlyPriceMinor : plan.yearlyPriceMinor;
  if (minor === null || !plan.currencyCode) return { amount: 'Quoted', period: 'by our team' };
  if (minor === 0) return { amount: 'Free', period: 'forever' };
  return {
    amount: formatMinorUnits(minor, plan.currencyCode),
    period: interval === 'month' ? 'per month' : 'per year',
  };
}

/**
 * The plan cards with a monthly/annual switch.
 *
 * Prices come from the server in minor units and are formatted with the same
 * helper the invoice uses, so the number a visitor sees is the number they are
 * charged. Nothing here decides access.
 */
export function PricingTable({
  plans,
  signedIn = false,
}: {
  plans: PricingPlan[];
  /** Signed-out visitors are sent to sign in before anything can be bought. */
  signedIn?: boolean;
}) {
  const [interval, setInterval] = useState<Interval>('month');

  return (
    <div className="space-y-6">
      <div className="flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
        <div
          role="group"
          aria-label="Billing interval"
          className="inline-flex rounded-sm border border-line bg-ink-900 p-1"
        >
          {(['month', 'year'] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setInterval(option)}
              aria-pressed={interval === option}
              className={`rounded-sm px-4 py-1.5 text-sm transition ${
                interval === option
                  ? 'bg-gold-500 font-semibold text-ink-950'
                  : 'text-muted-strong hover:text-cream'
              }`}
            >
              {option === 'month' ? 'Monthly' : 'Annual'}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted">Annual billing saves two months.</p>
      </div>

      <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {plans.map((plan) => {
          const price = priceLine(plan, interval);
          const popular = plan.code === 'pro';
          return (
            <li
              key={plan.code}
              className={`flex flex-col rounded-sm border p-5 ${
                popular ? 'border-gold-600/70 bg-gold-500/5' : 'border-line bg-ink-900/60'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-xl text-cream">{plan.name}</h3>
                {popular ? <Badge variant="gold">Most popular</Badge> : null}
              </div>
              <p className="mt-1 text-xs text-muted">{plan.description}</p>

              <p className="mt-4 font-display text-2xl text-cream">
                {price.amount}
                <span className="ml-1 text-xs font-normal text-muted">{price.period}</span>
              </p>
              {interval === 'year' && plan.annualSavingMinor ? (
                <p className="mt-1 text-xs text-gold-300">
                  Saves {formatMinorUnits(plan.annualSavingMinor, plan.currencyCode ?? 'NGN')} a
                  year
                </p>
              ) : (
                <p className="mt-1 text-xs text-muted">
                  {plan.requiresOrganisation ? 'For organisations' : 'For individuals'}
                </p>
              )}

              <ul className="mt-4 flex-1 space-y-2 text-sm text-cream">
                {plan.features.map((feature) => (
                  <li key={feature} className="flex items-start gap-2">
                    <span aria-hidden="true" className="mt-1.5 size-1.5 shrink-0 bg-gold-500" />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>

              {plan.planned && plan.planned.length > 0 ? (
                <p className="mt-3 text-xs text-muted">
                  Planned, not available yet: {plan.planned.join(' · ')}
                </p>
              ) : null}

              <div className="mt-5">
                {plan.monthlyPriceMinor === null ? (
                  <Link
                    href="#contact-sales"
                    className="inline-flex w-full items-center justify-center rounded-sm border border-gold-600/70 px-4 py-2 text-sm font-semibold text-gold-300 hover:bg-gold-500/10"
                  >
                    Contact sales
                  </Link>
                ) : (
                  <Link
                    href={
                      plan.monthlyPriceMinor === 0
                        ? signedIn
                          ? '/workspace'
                          : '/register'
                        : signedIn
                          ? upgradeHref(plan.code, interval)
                          : `/sign-in?next=${encodeURIComponent(upgradeHref(plan.code, interval))}`
                    }
                    className={`inline-flex w-full items-center justify-center rounded-sm px-4 py-2 text-sm font-semibold ${
                      popular
                        ? 'bg-gold-500 text-ink-950 hover:bg-gold-400'
                        : 'border border-line text-cream hover:border-gold-600/70 hover:text-gold-200'
                    }`}
                  >
                    {plan.monthlyPriceMinor === 0
                      ? 'Start free'
                      : signedIn
                        ? `Choose ${plan.name}`
                        : 'Sign in to subscribe'}
                  </Link>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <p className="text-center text-xs text-muted">
        Prices are in Nigerian naira. Card and transfer checkout runs through Paystack when live
        payments are enabled for this environment; until then a checkout creates an invoice and the
        plan does not activate.
      </p>
    </div>
  );
}
