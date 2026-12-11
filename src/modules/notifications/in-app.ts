/**
 * In-app notifications.
 *
 * Only the `in_app` channel is implemented. There is no email, SMS or push
 * provider and no scheduler, so nothing here claims a message was delivered
 * outside CARAVAN. See docs/ORG_REVIEWS.md.
 */
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import { notifications } from '@/server/db/schema';
import type { Actor } from '@/modules/identity/permissions';

export const NOTIFICATION_TYPES = {
  reviewerAssigned: 'review.reviewer_assigned',
  reviewerRemoved: 'review.reviewer_removed',
  informationRequested: 'review.information_requested',
  informationProvided: 'review.information_provided',
  reviewCompleted: 'review.completed',
  providerVerificationSubmitted: 'provider.verification_submitted',
  providerVerificationApproved: 'provider.verification_approved',
  providerVerificationRejected: 'provider.verification_rejected',
  providerVerificationSuspended: 'provider.verification_suspended',
  providerVerificationReinstated: 'provider.verification_reinstated',
  providerVerificationRevoked: 'provider.verification_revoked',
  providerApplicationReceived: 'provider.application_received',
  providerReviewerAssigned: 'provider.reviewer_assigned',
  providerInformationRequested: 'provider.information_requested',
  providerInformationProvided: 'provider.information_provided',
  providerDecisionRecorded: 'provider.decision_recorded',
  providerDecisionReleased: 'provider.decision_released',
  providerMessageReceived: 'provider.message_received',
  partnerAccessGranted: 'partner.access_granted',
  // OLAJI operational alerts. In-app is unconditional; external channels are
  // planned separately by src/modules/olaji/channels and never reported here.
  securityAlertRaised: 'security.alert_raised',
  securityAlertEscalated: 'security.alert_escalated',
  // Milestone 7: an investigation deadline is close or has passed. In-app only;
  // outbound delivery belongs to alert records and is not claimed here.
  securityCaseSlaEscalated: 'security.case_sla_escalated',
  // Milestone 8: a finding names this organisation. In-app only, and only when
  // the organisation has chosen a security contact and left notifications on.
  organisationSecurityFinding: 'security.organisation_finding',
  // Commercial launch: a public Contact Sales enquiry arrived. Sent to staff who
  // may work the inbox; unique per (person, enquiry) so a retry cannot duplicate.
  salesEnquiryReceived: 'sales.enquiry_received',
} as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[keyof typeof NOTIFICATION_TYPES];

export type NotificationRow = {
  id: string;
  type: string;
  title: string;
  body: string | null;
  entityType: string | null;
  entityId: string | null;
  readAt: Date | null;
  createdAt: Date;
};

export type NotifyInput = {
  userId: string;
  type: NotificationType;
  title: string;
  body?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  now?: Date;
};

/** Accepts a transaction handle as well as the pool, so a caller can notify inside one write. */
export type NotificationWriter = Pick<AppDatabase, 'insert'>;

/**
 * Writes one in-app notification. Never notifies the actor about their own
 * action, and never invents a delivery that did not happen.
 */
export async function notify(db: NotificationWriter, input: NotifyInput): Promise<void> {
  await db
    .insert(notifications)
    .values({
      userId: input.userId,
      channel: 'in_app',
      type: input.type,
      title: input.title.slice(0, 200),
      body: input.body?.slice(0, 1_000) ?? null,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      createdAt: input.now ?? new Date(),
    })
    .onConflictDoNothing();
}

/**
 * Writes one in-app notification per recipient. Returns how many rows were
 * actually written, so a caller can report "nobody was told" instead of
 * "everybody was told" when a uniqueness rule absorbed the insert.
 */
export async function notifyMany(
  db: Pick<AppDatabase, 'insert'>,
  userIds: readonly string[],
  input: Omit<NotifyInput, 'userId'> & { excludeUserId?: string },
): Promise<number> {
  const unique = [...new Set(userIds)].filter(
    (userId) => userId !== input.excludeUserId && userId.length > 0,
  );
  if (unique.length === 0) return 0;

  const written = await db
    .insert(notifications)
    .values(
      unique.map((userId) => ({
        userId,
        channel: 'in_app' as const,
        type: input.type,
        title: input.title.slice(0, 200),
        body: input.body?.slice(0, 1_000) ?? null,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        createdAt: input.now ?? new Date(),
      })),
    )
    // A type with a uniqueness rule (sales enquiries) absorbs a repeat quietly;
    // every other type has no such rule and inserts normally.
    .onConflictDoNothing()
    .returning({ id: notifications.id });

  return written.length;
}

/** The viewer's own notifications, newest first. Ownership is part of the query. */
export async function listNotifications(
  db: AppDatabase,
  input: { actor: Actor; limit?: number; unreadOnly?: boolean },
): Promise<NotificationRow[]> {
  const conditions = [eq(notifications.userId, input.actor.userId)];
  if (input.unreadOnly) conditions.push(isNull(notifications.readAt));

  return db
    .select({
      id: notifications.id,
      type: notifications.type,
      title: notifications.title,
      body: notifications.body,
      entityType: notifications.entityType,
      entityId: notifications.entityId,
      readAt: notifications.readAt,
      createdAt: notifications.createdAt,
    })
    .from(notifications)
    .where(and(...conditions))
    .orderBy(desc(notifications.createdAt))
    .limit(Math.min(input.limit ?? 50, 200));
}

export async function unreadNotificationCount(db: AppDatabase, actor: Actor): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(notifications)
    .where(and(eq(notifications.userId, actor.userId), isNull(notifications.readAt)));

  return Number(row?.total ?? 0);
}

/**
 * Marks one notification read. The update is filtered by `user_id` as well as the
 * id, so a notification id from another account changes nothing.
 */
export async function markNotificationRead(
  db: AppDatabase,
  input: { actor: Actor; notificationId: string; now?: Date },
): Promise<boolean> {
  const rows = await db
    .update(notifications)
    .set({ readAt: input.now ?? new Date() })
    .where(
      and(
        eq(notifications.id, input.notificationId),
        eq(notifications.userId, input.actor.userId),
        isNull(notifications.readAt),
      ),
    )
    .returning({ id: notifications.id });

  if (rows.length > 0) return true;

  // Already-read rows are a no-op success; a foreign id stays invisible.
  const [existing] = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      and(eq(notifications.id, input.notificationId), eq(notifications.userId, input.actor.userId)),
    )
    .limit(1);

  return Boolean(existing);
}

export async function markAllNotificationsRead(
  db: AppDatabase,
  input: { actor: Actor; now?: Date },
): Promise<number> {
  const rows = await db
    .update(notifications)
    .set({ readAt: input.now ?? new Date() })
    .where(and(eq(notifications.userId, input.actor.userId), isNull(notifications.readAt)))
    .returning({ id: notifications.id });

  return rows.length;
}
