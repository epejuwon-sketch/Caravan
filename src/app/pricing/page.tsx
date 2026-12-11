import type { Metadata } from 'next';
import Link from 'next/link';
import { ContactSalesForm } from '@/components/billing/contact-sales-form';
import { PricingTable, type PricingPlan } from '@/components/billing/pricing-table';
import { Badge } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import { formatMinorUnits } from '@/lib/money';
import {
  COMPARISON_ROWS,
  comparisonValue,
  type ComparisonRow,
} from '@/modules/billing/capabilities';
import { plannedCapabilityLabels } from '@/modules/billing/gates';
import { loadPlanViews } from '@/modules/billing/overview';
import { annualSavingMinor, PLAN_CATALOGUE } from '@/modules/billing/plans';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { DatabaseNotConfiguredError, getDb } from '@/server/db/client';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Pricing',
  description:
    'Seven CARAVAN plans: Free, Starter, Pro, Business, Enterprise, Institutional and Custom. Public opportunity discovery stays free.',
};

const FAQ = [
  {
    question: 'Is the public opportunity catalogue free?',
    answer:
      'Yes. Searching, filtering and reading every published, verified opportunity never requires a plan. Plans add workspace capacity, AURIELA turns and organisation features.',
  },
  {
    question: 'What happens when I reach a limit?',
    answer:
      'The next action is refused with the reason and the figure. Nothing you already have is deleted or hidden: existing saved opportunities, applications and records stay exactly where they are.',
  },
  {
    question: 'How does billing work today?',
    answer:
      'Checkout creates an invoice. A plan activates only after a verified payment, and card and transfer payments run through Paystack when live payments are enabled for this environment. If payments are not configured, the interface says so instead of pretending checkout works.',
  },
  {
    question: 'Do I need a plan to work as an organisation?',
    answer:
      'No. Organisations and their members exist without a paid plan. Organisation plans add shared allowances, team seats and the review and reporting features listed in the comparison table.',
  },
  {
    question: 'How is a Custom plan priced?',
    answer:
      'By a person, after a conversation. Send an enquiry and someone will reply by email. No price is generated automatically and no charge is made from this page.',
  },
  {
    question: 'Is annual billing charged monthly?',
    answer:
      'No. Annual billing is one payment for twelve months at a lower total than twelve monthly payments. The saving is shown on each card.',
  },
];

type PricingPlanWithAccess = PricingPlan & {
  entitlements: string[];
  limits: Record<string, number | null>;
  planned: string[];
};

function pricingPlansFromCatalogue(): PricingPlanWithAccess[] {
  return PLAN_CATALOGUE.filter((plan) => plan.isPublic && plan.isActive).map((plan) => ({
    code: plan.code,
    name: plan.name,
    description: plan.description,
    features: [...plan.features],
    monthlyPriceMinor: plan.monthlyPriceMinor,
    yearlyPriceMinor: plan.yearlyPriceMinor,
    currencyCode: plan.currencyCode,
    annualSavingMinor: annualSavingMinor(plan),
    requiresOrganisation: plan.requiresOrganisation,
    entitlements: [...plan.entitlements],
    limits: { ...plan.limits },
    planned: plannedCapabilityLabels(plan.entitlements),
  }));
}

async function loadPricingPlans(): Promise<{
  plans: PricingPlanWithAccess[];
  source: 'database' | 'catalogue';
}> {
  try {
    const db = getDb();
    const views = await loadPlanViews(db);
    return {
      source: 'database',
      plans: views.map((plan) => ({
        code: plan.code,
        name: plan.name,
        description: plan.description,
        features: plan.features,
        monthlyPriceMinor: plan.monthlyPriceMinor,
        yearlyPriceMinor: plan.yearlyPriceMinor,
        currencyCode: plan.currencyCode,
        annualSavingMinor: annualSavingMinor(plan),
        requiresOrganisation: plan.requiresOrganisation,
        entitlements: plan.entitlements,
        limits: plan.limits,
        planned: plannedCapabilityLabels(plan.entitlements),
      })),
    };
  } catch (error) {
    if (error instanceof DatabaseNotConfiguredError) {
      return { source: 'catalogue', plans: pricingPlansFromCatalogue() };
    }
    throw error;
  }
}

function cell(
  plan: {
    code: string;
    name: string;
    entitlements: readonly string[];
    limits: Record<string, number | null>;
  },
  row: ComparisonRow,
): string {
  const value = comparisonValue(
    {
      code: plan.code,
      name: plan.name,
      entitlements: plan.entitlements,
      limits: plan.limits,
    },
    row,
  );

  if (value.kind === 'yes') return 'Included';
  if (value.kind === 'no') return '—';
  if (value.value === null) return 'Negotiated';
  return new Intl.NumberFormat('en-NG').format(value.value);
}

export default async function PricingPage() {
  const [{ plans, source }, viewer] = await Promise.all([loadPricingPlans(), loadViewer()]);
  const csrfToken = await getCsrfToken();

  const display = plans.filter((plan) => plan.code !== 'custom');
  const quoted = plans.find((plan) => plan.code === 'custom');
  const defaultName =
    viewer.status === 'authenticated' ? (viewer.context.user.displayName ?? undefined) : undefined;
  const defaultEmail =
    viewer.status === 'authenticated' ? (viewer.context.user.email ?? undefined) : undefined;

  const largestSaving = Math.max(0, ...plans.map((plan) => plan.annualSavingMinor ?? 0));

  return (
    <div className="container-page max-w-6xl space-y-16 py-12">
      <header className="space-y-4 text-center">
        <p className="text-xs font-semibold tracking-[0.2em] text-gold-400 uppercase">
          Plans and pricing
        </p>
        <h1 className="font-display text-4xl text-cream sm:text-5xl">
          Fund the work. Not the guesswork.
        </h1>
        <p className="mx-auto max-w-2xl text-sm leading-relaxed text-muted-strong">
          Seven plans for individuals, teams and institutions. Every plan starts from the same
          verified opportunity catalogue; the difference is capacity, AURIELA turns and organisation
          workflow.
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <Badge variant="gold">Naira pricing</Badge>
          <Badge variant="muted">Cancel before renewal</Badge>
          <Badge variant="muted">Public catalogue always free</Badge>
        </div>
      </header>

      <section aria-labelledby="plans-heading" className="space-y-6">
        <h2 id="plans-heading" className="sr-only">
          Plans
        </h2>
        <PricingTable
          signedIn={viewer.status === 'authenticated'}
          plans={display.map((plan) => ({
            code: plan.code,
            name: plan.name,
            description: plan.description,
            features: plan.features,
            monthlyPriceMinor: plan.monthlyPriceMinor,
            yearlyPriceMinor: plan.yearlyPriceMinor,
            currencyCode: plan.currencyCode,
            annualSavingMinor: plan.annualSavingMinor,
            requiresOrganisation: plan.requiresOrganisation,
            planned: plannedCapabilityLabels(plan.entitlements),
          }))}
        />
        {source === 'catalogue' ? (
          <p className="text-center text-xs text-muted">
            This environment has no database configured, so these prices are read from the
            application catalogue. No subscription can be started here.
          </p>
        ) : null}
      </section>

      {quoted ? (
        <section aria-labelledby="custom-heading">
          <div className="flex flex-col gap-4 rounded-sm border border-gold-600/50 bg-gold-500/5 p-6 md:flex-row md:items-center md:justify-between">
            <div>
              <h2 id="custom-heading" className="font-display text-2xl text-cream">
                Custom
              </h2>
              <p className="mt-1 max-w-2xl text-sm text-muted-strong">
                For funding providers and partners with bespoke requirements: provider portal, a
                negotiated integration and dedicated support. Allowances and price are agreed with
                you, not generated here.
              </p>
            </div>
            <Link
              href="#contact-sales"
              className="inline-flex shrink-0 items-center justify-center rounded-sm bg-gold-500 px-5 py-2.5 text-sm font-semibold text-ink-950 hover:bg-gold-400"
            >
              Talk to us
            </Link>
          </div>
        </section>
      ) : null}

      <section aria-labelledby="compare-heading" className="space-y-4">
        <div className="space-y-2">
          <h2 id="compare-heading" className="font-display text-2xl text-cream">
            Compare plans
          </h2>
          <p className="max-w-2xl text-sm text-muted">
            Read from the same catalogue the server enforces. A dash means the plan does not include
            the capability.
          </p>
        </div>

        <div className="overflow-x-auto rounded-sm border border-line">
          <table className="w-full min-w-[52rem] border-collapse text-sm">
            <caption className="sr-only">
              CARAVAN plan comparison: capabilities and allowances by plan
            </caption>
            <thead>
              <tr className="border-b border-line bg-ink-900/80">
                <th
                  scope="col"
                  className="sticky left-0 z-10 bg-ink-900/95 px-4 py-3 text-left text-xs font-semibold tracking-wide text-muted-strong"
                >
                  Capability
                </th>
                {plans.map((plan) => (
                  <th
                    key={plan.code}
                    scope="col"
                    className="px-4 py-3 text-center text-xs font-semibold tracking-wide text-muted-strong"
                  >
                    {plan.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {COMPARISON_ROWS.map((row) => (
                <tr key={row.label} className="border-b border-line/60 last:border-0">
                  <th
                    scope="row"
                    className="sticky left-0 z-10 bg-ink-950/95 px-4 py-2.5 text-left font-normal text-cream"
                  >
                    {row.label}
                  </th>
                  {plans.map((plan) => {
                    const value = cell(plan, row);
                    return (
                      <td
                        key={`${plan.code}-${row.label}`}
                        className={`px-4 py-2.5 text-center ${
                          value === '—' ? 'text-muted/60' : 'text-cream'
                        }`}
                      >
                        {value}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="faq-heading" className="space-y-4">
        <h2 id="faq-heading" className="font-display text-2xl text-cream">
          Questions people actually ask
        </h2>
        <dl className="grid gap-4 md:grid-cols-2">
          {FAQ.map((item) => (
            <div key={item.question} className="rounded-sm border border-line bg-ink-900/60 p-5">
              <dt className="text-sm font-semibold text-cream">{item.question}</dt>
              <dd className="mt-2 text-sm leading-relaxed text-muted-strong">{item.answer}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section id="contact-sales" aria-labelledby="contact-heading">
        <FormSection
          title="Contact sales"
          description="For Custom, Institutional procurement or a plan that needs configuring. We reply by email."
        >
          <ContactSalesForm
            csrfToken={csrfToken}
            defaultName={defaultName}
            defaultEmail={defaultEmail}
          />
        </FormSection>
      </section>

      <footer className="space-y-2 border-t border-line pt-6 text-xs text-muted">
        <p>
          Prices shown are monthly or annual totals in Nigerian naira. Annual billing is one payment
          for twelve months
          {largestSaving > 0
            ? `, saving up to ${formatMinorUnits(largestSaving, 'NGN')} a year`
            : ''}
          .
        </p>
        <p>
          Nothing on this page activates a plan. Compare plans inside your workspace at{' '}
          <Link href="/billing/plans" className="text-gold-300 hover:text-gold-200">
            billing
          </Link>
          .
        </p>
      </footer>
    </div>
  );
}
