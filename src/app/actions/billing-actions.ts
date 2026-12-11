'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import {
  getRequestMeta,
  loadViewer,
  requireViewer,
  type ActionResult,
} from '@/modules/identity/current-user';
import { AuthorisationError } from '@/modules/identity/permissions';
import { findOrganisationBySlug } from '@/modules/organisations/service';
import {
  cancelSubscription,
  requestPlanChange,
  resumeSubscription,
  startCheckout,
} from '@/modules/billing/subscriptions';
import {
  organisationBillingScope,
  selfBillingScope,
  type BillingScopeRef,
} from '@/modules/billing/access';
import { reconcilePaymentAttempt } from '@/modules/billing/payments/webhooks';
import { resolvePaymentProvider } from '@/modules/billing/payments/config';
import { appBaseUrl } from '@/lib/app-url';
import type { BillingInterval } from '@/server/db/schema/enums';
import { submitSalesEnquiry } from '@/modules/billing/enquiries';
import { DATABASE_UNAVAILABLE_RESULT, field, guardCsrf, tryGetDb, values } from './helpers';

function forbidden(): ActionResult {
  return { status: 'error', message: 'You do not have permission to change this billing record.' };
}

function parseInterval(value: string): BillingInterval {
  return value === 'year' ? 'year' : 'month';
}

/**
 * Resolves the billing scope from the form. An organisation scope is resolved by
 * slug and re-authorised from the database on every call: the slug in a form is
 * a lookup key, never proof of access.
 */
async function resolveScope(
  actor: Parameters<typeof selfBillingScope>[0],
  formData: FormData,
): Promise<BillingScopeRef> {
  const organisationSlug = field(formData, 'organisationSlug').trim();
  if (!organisationSlug) return selfBillingScope(actor);

  const db = tryGetDb();
  if (!db) throw new Error('Database unavailable.');
  const organisation = await findOrganisationBySlug(db, organisationSlug);
  if (!organisation) throw new AuthorisationError();
  return organisationBillingScope(actor, organisation.id, 'manage');
}

function revalidateBilling(organisationSlug: string): void {
  revalidatePath('/billing');
  revalidatePath('/billing/plans');
  revalidatePath('/billing/invoices');
  revalidatePath('/billing/subscription');
  revalidatePath('/admin/billing');
  if (organisationSlug) revalidatePath(`/organisations/${organisationSlug}/billing`);
}

export async function startCheckoutAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const viewer = await requireViewer();
    const meta = await getRequestMeta();
    const scope = await resolveScope(viewer.actor, formData);
    const organisationSlug = field(formData, 'organisationSlug').trim();
    const interval = parseInterval(field(formData, 'interval'));
    const planCode = field(formData, 'planCode').trim();
    const supersedes = field(formData, 'supersedesSubscriptionId').trim();

    const result = await startCheckout(db, {
      actor: viewer.actor,
      scope,
      planCode,
      interval,
      email: viewer.user.email,
      callbackUrl: `${appBaseUrl()}/billing/checkout/return`,
      now: new Date(),
      supersedesSubscriptionId: supersedes || null,
      ipHash: meta.ipHash,
    });

    if (!result.ok) {
      return {
        status: 'error',
        message: result.message,
        details:
          result.code === 'payments_unavailable'
            ? ['No payment provider is configured.']
            : undefined,
      };
    }

    revalidateBilling(organisationSlug);

    if (result.authorizationUrl) {
      redirect(result.authorizationUrl);
    }

    return {
      status: 'success',
      message: `Checkout started with ${result.providerLabel}. Reference ${result.reference}.`,
      notice: result.sandbox
        ? 'Sandbox mode: no money can move. The subscription stays pending until a verified payment is recorded.'
        : undefined,
    };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function cancelSubscriptionAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const viewer = await requireViewer();
    const meta = await getRequestMeta();
    const scope = await resolveScope(viewer.actor, formData);
    const organisationSlug = field(formData, 'organisationSlug').trim();

    const result = await cancelSubscription(db, {
      actor: viewer.actor,
      scope,
      subscriptionId: field(formData, 'subscriptionId'),
      immediately: field(formData, 'immediately') === 'true',
      now: new Date(),
      ipHash: meta.ipHash,
    });

    if (!result.ok) return { status: 'error', message: result.message };
    revalidateBilling(organisationSlug);
    return { status: 'success', message: result.notice };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function resumeSubscriptionAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const viewer = await requireViewer();
    const meta = await getRequestMeta();
    const scope = await resolveScope(viewer.actor, formData);
    const organisationSlug = field(formData, 'organisationSlug').trim();

    const result = await resumeSubscription(db, {
      actor: viewer.actor,
      scope,
      subscriptionId: field(formData, 'subscriptionId'),
      now: new Date(),
      ipHash: meta.ipHash,
    });

    if (!result.ok) return { status: 'error', message: result.message };
    revalidateBilling(organisationSlug);
    return { status: 'success', message: result.notice };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function requestPlanChangeAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const viewer = await requireViewer();
    const meta = await getRequestMeta();
    const scope = await resolveScope(viewer.actor, formData);
    const organisationSlug = field(formData, 'organisationSlug').trim();

    const result = await requestPlanChange(db, {
      actor: viewer.actor,
      scope,
      subscriptionId: field(formData, 'subscriptionId'),
      planCode: field(formData, 'planCode').trim(),
      interval: parseInterval(field(formData, 'interval')),
      now: new Date(),
      ipHash: meta.ipHash,
    });

    if (!result.ok) return { status: 'error', message: result.message };
    revalidateBilling(organisationSlug);
    return { status: 'success', message: result.notice };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

/**
 * Re-checks a payment server-side. The browser only supplies the reference; the
 * provider is asked directly whether money moved.
 */
export async function reconcilePaymentAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const viewer = await requireViewer();
  const meta = await getRequestMeta();
  const resolved = resolvePaymentProvider();
  if (!resolved.ok) {
    return { status: 'error', message: resolved.message };
  }

  const reference = field(formData, 'reference').trim();
  if (!reference) return { status: 'error', message: 'No payment reference was supplied.' };

  const result = await reconcilePaymentAttempt(db, {
    provider: resolved.provider,
    reference,
    now: new Date(),
    actorUserId: viewer.actor.userId,
    ipHash: meta.ipHash,
  });

  revalidatePath('/billing');
  revalidatePath('/billing/invoices');

  switch (result.status) {
    case 'paid':
      return {
        status: 'success',
        message: 'Payment verified. Your subscription is active.',
      };
    case 'pending':
      return {
        status: 'error',
        message: 'The provider has not confirmed this payment yet. Nothing has been activated.',
        details: ['If you just paid, wait a moment and check again.'],
      };
    case 'failed':
      return {
        status: 'error',
        message: 'This payment did not complete. No access was granted.',
        details: result.reason ? [`Reason: ${result.reason.replace(/_/g, ' ')}.`] : undefined,
      };
    default:
      return { status: 'error', message: 'That payment reference is not known to CARAVAN.' };
  }
}

export async function submitSalesEnquiryAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const viewer = await loadViewer();
  const meta = await getRequestMeta();

  const outcome = await submitSalesEnquiry(db, {
    raw: values(formData, [
      'name',
      'email',
      'organisationName',
      'countryCode',
      'organisationType',
      'planInterest',
      'seats',
      'message',
    ]),
    userId: viewer.status === 'authenticated' ? viewer.context.actor.userId : null,
    ipHash: meta.ipHash,
  });

  if (!outcome.ok) {
    return {
      status: 'error',
      message: outcome.message,
      fieldErrors: 'fieldErrors' in outcome ? outcome.fieldErrors : undefined,
    };
  }

  return {
    status: 'success',
    message: 'Thank you. Your enquiry is recorded.',
    notice: outcome.notificationFailed
      ? 'The enquiry is stored, but our team could not be notified automatically. It is visible to administrators.'
      : outcome.staffNotified > 0
        ? 'Our team has been notified. No plan is active and no charge has been made.'
        : 'No staff notification was sent. The enquiry is stored and visible to administrators.',
  };
}
