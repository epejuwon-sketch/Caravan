import "server-only";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import {
  requireOrganisationPermission,
  requireOrganisationView,
} from "@/modules/authz/organisation";
import type { Database } from "@/modules/database/client";
import type { Subscription } from "@/modules/database/schema";
import { requireReviewer } from "@/modules/review/authorisation";

/**
 * Who a billing record belongs to.
 *
 * A subscription or invoice belongs to exactly one subject: a person or an
 * organisation. An organisation id on its own grants nothing; reading an
 * organisation's billing requires an active membership whose role carries the
 * billing permission, and changing it requires the management permission.
 */
export interface BillingSubject {
  readonly kind: "user" | "organisation";
  readonly userId: string | null;
  readonly organisationId: string | null;
  readonly label: string;
}

export interface BillingSubjectOptions {
  readonly organisationId?: string | null | undefined | undefined;
  readonly manage?: boolean;
}

export async function resolveBillingSubject(
  db: Database,
  actor: Actor,
  options: BillingSubjectOptions = {},
): Promise<BillingSubject> {
  if (options.organisationId) {
    const access = await requireOrganisationPermission(
      db,
      actor,
      options.organisationId,
      options.manage ? "organisation:billing_manage" : "organisation:billing_view",
    );
    return {
      kind: "organisation",
      userId: null,
      organisationId: access.organisationId,
      label: "Organisation billing",
    };
  }
  return {
    kind: "user",
    userId: actor.userId,
    organisationId: null,
    label: "Personal billing",
  };
}

/**
 * Subject resolution for a limit check.
 *
 * Any active member can be counted, because the action itself already checked
 * the permission it needs. Requiring billing rights here would wrongly block a
 * member from creating an application their role allows.
 */
export async function resolveUsageSubject(
  db: Database,
  actor: Actor,
  options: BillingSubjectOptions = {},
): Promise<BillingSubject> {
  if (options.organisationId) {
    const access = await requireOrganisationView(db, actor, options.organisationId);
    return {
      kind: "organisation",
      userId: null,
      organisationId: access.organisationId,
      label: "Organisation billing",
    };
  }
  return {
    kind: "user",
    userId: actor.userId,
    organisationId: null,
    label: "Personal billing",
  };
}

export async function requireCommercialManager(
  db: Database,
  actor: Actor,
): Promise<{ readonly userId: string }> {
  const reviewer = await requireReviewer(db, actor, "commercial.manage");
  return { userId: reviewer.userId };
}

/** Reads require ownership; a foreign id is reported as missing, never as forbidden. */
export function assertSubscriptionAccess(
  subject: BillingSubject,
  subscription: Pick<Subscription, "ownerUserId" | "ownerOrganisationId">,
): void {
  const matches =
    subject.kind === "user"
      ? subscription.ownerUserId === subject.userId
      : subscription.ownerOrganisationId === subject.organisationId;
  if (!matches) {
    throw new AppError("Subscription not found.", { code: "NOT_FOUND" });
  }
}
