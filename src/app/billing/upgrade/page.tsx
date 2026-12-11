import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { UpgradeConfirmForm } from '@/components/billing/upgrade-form';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button-link';
import { FormSection } from '@/components/ui/field';
import { formatMinorUnits } from '@/lib/money';
import {
  organisationBillingScope,
  selfBillingScope,
  type BillingScopeRef,
} from '@/modules/billing/access';
import { entitlementLabel, formatLimit, limitLabel } from '@/modules/billing/labels';
import { getPlanByCode } from '@/modules/billing/plans';
import { previewUpgrade } from '@/modules/billing/upgrade';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { AuthorisationError, canOrganisation } from '@/modules/identity/permissions';
import { findOrganisationBySlug, listOrganisationsForActor } from '@/modules/organisations/service';
import { getDb } from '@/server/db/client';
import type { BillingInterval } from '@/server/db/schema/enums';

export const metadata: Metadata = { title: 'Change plan' };
export const dynamic = 'force-dynamic';

type SearchParams = { plan?: string; interval?: string; organisation?: string };

function parseInterval(value: string | undefined): BillingInterval {
  return value === 'year' ? 'year' : 'month';
}

/**
 * The review step between the public pricing page and a checkout.
 *
 * The plan and interval arrive in the URL, but nothing here trusts them for more
 * than a lookup: the price, the current subscription and every refusal come from
 * the database through `previewUpgrade`.
 */
export default async function UpgradePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const query = await searchParams;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);

  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return <ConfigurationNotice feature="Plan changes" />;
  if (viewer.status === 'anonymous') {
    redirect(`/sign-in?next=${encodeURIComponent(`/billing/upgrade?${params.toString()}`)}`);
  }

  const { actor } = viewer.context;
  const db = getDb();
  const planCode = (query.plan ?? '').trim();
  const interval = parseInterval(query.interval);
  const organisationSlug = (query.organisation ?? '').trim();

  const plan = planCode ? await getPlanByCode(db, planCode) : null;
  if (!plan || !plan.isActive) {
    return (
      <div className="container-page max-w-2xl space-y-4 py-16">
        <p className="eyebrow">Billing</p>
        <h1 className="font-display text-2xl text-cream">That plan is not available</h1>
        <p className="text-sm text-muted">
          The plan in this link is not in the catalogue. Nothing has been charged.
        </p>
        <ButtonLink href="/pricing" variant="primary">
          Back to plans
        </ButtonLink>
      </div>
    );
  }

  // An organisation plan needs an organisation the viewer can pay for. The slug
  // is a lookup key; `organisationBillingScope` re-authorises it from the
  // database and throws when the viewer does not hold billing management.
  let scope: BillingScopeRef = selfBillingScope(actor);
  let organisationName: string | null = null;
  let orgChoices: Array<{ slug: string; name: string }> = [];

  if (organisationSlug) {
    const organisation = await findOrganisationBySlug(db, organisationSlug);
    if (!organisation) {
      return (
        <div className="container-page max-w-2xl space-y-4 py-16">
          <p className="eyebrow">Billing</p>
          <h1 className="font-display text-2xl text-cream">Organisation not found</h1>
          <p className="text-sm text-muted">
            You may not manage billing for that organisation, or it no longer exists.
          </p>
          <ButtonLink href="/pricing" variant="secondary">
            Back to plans
          </ButtonLink>
        </div>
      );
    }
    try {
      scope = organisationBillingScope(actor, organisation.id, 'manage');
      organisationName = organisation.name;
    } catch (error) {
      if (!(error instanceof AuthorisationError)) throw error;
      return (
        <div className="container-page max-w-2xl space-y-4 py-16">
          <p className="eyebrow">Billing</p>
          <h1 className="font-display text-2xl text-cream">You cannot change this plan</h1>
          <p className="text-sm text-muted">
            Only an owner of {organisation.name} can change its subscription. Nothing has been
            charged.
          </p>
          <ButtonLink href={`/organisations/${organisation.slug}`} variant="secondary">
            Back to the organisation
          </ButtonLink>
        </div>
      );
    }
  } else if (plan.requiresOrganisation) {
    const memberships = await listOrganisationsForActor(db, actor);
    orgChoices = memberships
      .filter((membership) => canOrganisation(membership.role, 'org.billing.manage'))
      .map((membership) => ({ slug: membership.slug, name: membership.name }));
  }

  const preview = await previewUpgrade(db, {
    actor,
    scope,
    planCode: plan.code,
    interval,
  });

  if (!preview.ok) {
    return (
      <div className="container-page max-w-2xl space-y-4 py-16">
        <p className="eyebrow">Billing</p>
        <h1 className="font-display text-2xl text-cream">This change cannot be made</h1>
        <p className="text-sm text-muted">{preview.message}</p>
        <ButtonLink href="/pricing" variant="secondary">
          Back to plans
        </ButtonLink>
      </div>
    );
  }

  const csrfToken = await getCsrfToken();
  const priceText = preview.price
    ? formatMinorUnits(preview.price.amountMinor, preview.price.currencyCode)
    : 'Quoted by our team';
  const perPeriod = preview.price ? (interval === 'year' ? 'per year' : 'per month') : '';
  const requiresOrgChoice =
    plan.requiresOrganisation && !organisationName && scope.scope === 'user';

  const disabledReason = requiresOrgChoice
    ? 'Choose the organisation that will hold this plan.'
    : preview.nextStep === 'payment_unavailable'
      ? `${preview.payment.reason ?? 'No payment provider is configured.'} Nothing will be charged.`
      : preview.nextStep === 'blocked'
        ? 'Resolve the item above first.'
        : preview.nextStep === 'contact_sales'
          ? 'This plan is quoted by our team rather than sold from the catalogue.'
          : null;

  return (
    <div className="container-page max-w-4xl space-y-8 py-12">
      <header className="space-y-3">
        <Link href="/pricing" className="text-xs text-gold-300 hover:text-gold-200">
          ← All plans
        </Link>
        <h1 className="font-display text-3xl text-cream">Review your plan change</h1>
        <p className="max-w-2xl text-sm text-muted">
          The price below is read from the plan catalogue when this page is requested, not from the
          link. Nothing is charged until a payment provider confirms a payment.
        </p>
      </header>

      <FormSection
        title={`${plan.name} — ${interval === 'year' ? 'annual' : 'monthly'}`}
        description={plan.description ?? undefined}
      >
        <div className="flex flex-wrap items-baseline gap-3">
          <span className="font-display text-3xl text-cream">{priceText}</span>
          <span className="text-sm text-muted">{perPeriod}</span>
          {organisationName ? <Badge variant="muted">For {organisationName}</Badge> : null}
          {plan.requiresOrganisation && !organisationName ? (
            <Badge variant="muted">Sold to organisations</Badge>
          ) : null}
        </div>

        <dl className="mt-5 grid gap-3 text-sm sm:grid-cols-2">
          {Object.entries(plan.limits ?? {}).map(([key, value]) => (
            <div key={key} className="flex justify-between gap-3">
              <dt className="text-muted">{limitLabel(key)}</dt>
              <dd className="text-cream">{formatLimit(value as number | null)}</dd>
            </div>
          ))}
        </dl>

        <p className="mt-4 text-xs text-muted">
          Includes: {plan.entitlements.map(entitlementLabel).join(' · ')}
        </p>
      </FormSection>

      {preview.current ? (
        <FormSection
          title="Current subscription"
          description={
            preview.current.inForce
              ? 'This is the subscription in force right now.'
              : 'This subscription is recorded but is not currently granting its entitlements.'
          }
        >
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="text-cream">{preview.current.planName}</span>
            <Badge variant={preview.current.inForce ? 'positive' : 'muted'}>
              {preview.current.status}
            </Badge>
            <span className="text-muted">
              {preview.current.interval === 'year' ? 'Annual' : 'Monthly'} ·{' '}
              {formatMinorUnits(preview.current.priceMinor, preview.current.currencyCode)}
            </span>
            {preview.current.currentPeriodEnd ? (
              <span className="text-muted">
                Period ends {preview.current.currentPeriodEnd.toISOString().slice(0, 10)}
              </span>
            ) : null}
          </div>
          {preview.current.cancelAtPeriodEnd ? (
            <p className="mt-2 text-xs text-amber-200">
              This subscription is set to end at the period end.
            </p>
          ) : null}
        </FormSection>
      ) : null}

      {requiresOrgChoice ? (
        <FormSection
          title="Which organisation?"
          description="Organisation plans are held by an organisation, and only an owner can start one."
        >
          {orgChoices.length === 0 ? (
            <p className="text-sm text-muted">
              You do not own an organisation yet. Create one first, then return to this plan.
            </p>
          ) : (
            <ul className="space-y-2">
              {orgChoices.map((organisation) => (
                <li key={organisation.slug}>
                  <Link
                    href={`/billing/upgrade?plan=${plan.code}&interval=${interval}&organisation=${organisation.slug}`}
                    className="inline-flex items-center gap-2 text-sm text-gold-300 hover:text-gold-200"
                  >
                    {organisation.name} →
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </FormSection>
      ) : null}

      {preview.blockers.length > 0 ? (
        <div
          role="status"
          className="rounded-sm border border-amber-700/50 bg-amber-500/5 p-4 text-sm text-amber-200"
        >
          <p className="font-semibold">This change is not available yet</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs">
            {preview.blockers.map((blocker) => (
              <li key={blocker.code}>{blocker.message}</li>
            ))}
          </ul>
          {preview.alternative ? (
            <p className="mt-2 text-xs">
              <Link
                href={`/billing/upgrade?plan=${preview.alternative}&interval=${interval}${
                  organisationSlug ? `&organisation=${organisationSlug}` : ''
                }`}
                className="text-gold-300 underline-offset-4 hover:underline"
              >
                Review {preview.alternative} instead
              </Link>
            </p>
          ) : null}
        </div>
      ) : null}

      <FormSection title="Next step">
        {preview.nextStep === 'contact_sales' ? (
          <>
            <p className="text-sm text-muted">
              {plan.name} is agreed with our team rather than bought from the catalogue. Tell us
              what you need and we will respond with a quote.
            </p>
            <div className="mt-4">
              <ButtonLink href="/pricing#contact-sales" variant="primary">
                Contact sales
              </ButtonLink>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm text-muted">
              {preview.nextStep === 'checkout_ready'
                ? 'A payment provider is configured. Continuing creates an invoice and sends you to the provider; the plan activates only after the payment is verified.'
                : preview.nextStep === 'payment_unavailable'
                  ? 'Payments are not enabled in this environment. Nothing can be charged, and no plan will change.'
                  : 'This change cannot start until the item above is resolved.'}
            </p>
            <div className="mt-4">
              <UpgradeConfirmForm
                csrfToken={csrfToken}
                planCode={plan.code}
                interval={interval}
                organisationSlug={organisationSlug || undefined}
                supersedesSubscriptionId={preview.supersedesSubscriptionId}
                disabledReason={disabledReason}
              />
            </div>
            {preview.nextStep === 'payment_unavailable' ? (
              <p className="mt-3 text-xs text-muted">
                Your current plan is unchanged. See{' '}
                <Link href="/billing" className="text-gold-300 underline-offset-4 hover:underline">
                  your billing page
                </Link>{' '}
                for what is active today.
              </p>
            ) : null}
          </>
        )}
      </FormSection>
    </div>
  );
}
