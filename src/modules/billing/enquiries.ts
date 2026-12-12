import { and, asc, desc, eq, gte, ilike, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { AppDatabase } from '@/server/db/types';
import { salesEnquiries, salesEnquiryEvents, salesEnquiryNotes, users } from '@/server/db/schema';
import type { SalesEnquiryStatus } from '@/server/db/schema/enums';
import { recordAuditEvent } from '@/modules/audit/audit';
import { AuthorisationError, canPlatform, type Actor } from '@/modules/identity/permissions';
import { consumeRateLimit, RATE_LIMITS, retryAfterMessage } from '@/modules/identity/rate-limit';
import { NOTIFICATION_TYPES, notifyMany } from '@/modules/notifications/in-app';

/**
 * Contact Sales enquiries.
 *
 * Two audiences share this module and must never share a query:
 *
 * - The public form writes a row. Nothing is sent, priced or promised
 *   automatically; the row exists so a person can follow it up.
 * - The staff inbox reads, assigns and annotates. Internal notes live in their
 *   own table and are not part of any customer-facing shape.
 */

/** Permission that gates every read and write in the staff inbox. */
export const SALES_INBOX_PERMISSION = 'platform.sales.manage' as const;

export const SALES_ENQUIRY_STATUSES: readonly SalesEnquiryStatus[] = [
  'new',
  'reviewing',
  'contacted',
  'qualified',
  'converted',
  'declined',
  'closed',
  'spam',
];

export const SALES_ENQUIRY_STATUS_LABELS: Record<SalesEnquiryStatus, string> = {
  new: 'New',
  reviewing: 'Reviewing',
  contacted: 'Contacted',
  qualified: 'Qualified',
  converted: 'Converted',
  declined: 'Declined',
  closed: 'Closed',
  spam: 'Spam',
};

/**
 * Allowed status moves. Terminal states can be reopened deliberately, because a
 * mistaken "declined" must be correctable without a database edit.
 */
const STATUS_TRANSITIONS: Record<SalesEnquiryStatus, readonly SalesEnquiryStatus[]> = {
  new: ['reviewing', 'contacted', 'declined', 'spam', 'closed'],
  reviewing: ['contacted', 'qualified', 'declined', 'spam', 'closed'],
  contacted: ['reviewing', 'qualified', 'declined', 'spam', 'closed'],
  qualified: ['contacted', 'converted', 'declined', 'closed'],
  converted: ['closed'],
  declined: ['reviewing'],
  closed: ['reviewing'],
  spam: ['reviewing'],
};

export function canTransition(from: SalesEnquiryStatus, to: SalesEnquiryStatus): boolean {
  if (from === to) return false;
  return STATUS_TRANSITIONS[from].includes(to);
}

export function allowedTransitions(from: SalesEnquiryStatus): readonly SalesEnquiryStatus[] {
  return STATUS_TRANSITIONS[from];
}

// ---------------------------------------------------------------------------
// Public submission
// ---------------------------------------------------------------------------

const enquirySchema = z.object({
  name: z.string().trim().min(2, 'Enter your name.').max(120),
  email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(320),
  organisationName: z.string().trim().max(200).optional(),
  countryCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/, 'Use a two-letter country code.')
    .optional(),
  organisationType: z.string().trim().max(80).optional(),
  planInterest: z.string().trim().max(40).default('custom'),
  seats: z.coerce.number().int().min(1).max(100_000).optional(),
  message: z.string().trim().max(2_000).optional(),
});

export type SalesEnquiryInput = z.input<typeof enquirySchema>;

export type SalesEnquiryOutcome =
  | {
      ok: true;
      id: string;
      /** How many staff members received an in-app notification. */
      staffNotified: number;
      /** True when the enquiry was saved but staff could not be notified. */
      notificationFailed: boolean;
    }
  | { ok: false; code: 'validation'; message: string; fieldErrors: Record<string, string[]> }
  | { ok: false; code: 'rate_limited'; message: string }
  | { ok: false; code: 'unavailable'; message: string };

function emptyToUndefined(value: unknown): unknown {
  return typeof value === 'string' && value.trim() === '' ? undefined : value;
}

export async function submitSalesEnquiry(
  db: AppDatabase,
  input: {
    raw: Record<string, unknown>;
    userId?: string | null;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<SalesEnquiryOutcome> {
  const now = input.now ?? new Date();

  const parsed = enquirySchema.safeParse({
    name: input.raw.name,
    email: input.raw.email,
    organisationName: emptyToUndefined(input.raw.organisationName),
    countryCode: emptyToUndefined(input.raw.countryCode),
    organisationType: emptyToUndefined(input.raw.organisationType),
    planInterest: emptyToUndefined(input.raw.planInterest) ?? 'custom',
    seats: emptyToUndefined(input.raw.seats),
    message: emptyToUndefined(input.raw.message),
  });

  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? 'form');
      fieldErrors[key] = [...(fieldErrors[key] ?? []), issue.message];
    }
    return {
      ok: false,
      code: 'validation',
      message: 'Check the highlighted fields.',
      fieldErrors,
    };
  }

  const limit = await consumeRateLimit(db, RATE_LIMITS.salesEnquiry, input.ipHash ?? 'unknown', {
    now,
  });
  if (!limit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) };
  }

  const value = parsed.data;
  const [row] = await db
    .insert(salesEnquiries)
    .values({
      name: value.name,
      email: value.email,
      organisationName: value.organisationName ?? null,
      countryCode: value.countryCode ?? null,
      organisationType: value.organisationType ?? null,
      planInterest: value.planInterest,
      seats: value.seats ?? null,
      message: value.message ?? null,
      source: 'pricing',
      createdByUserId: input.userId ?? null,
      ipHash: input.ipHash ?? null,
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: salesEnquiries.id });

  if (!row) return { ok: false, code: 'unavailable', message: 'The enquiry could not be saved.' };

  await db.insert(salesEnquiryEvents).values({
    enquiryId: row.id,
    kind: 'created',
    actorUserId: input.userId ?? null,
    toStatus: 'new',
    metadata: { planInterest: value.planInterest, source: 'pricing' },
    createdAt: now,
  });

  await recordAuditEvent(db, {
    actorType: input.userId ? 'user' : 'system',
    actorUserId: input.userId ?? null,
    action: 'sales.enquiry.created',
    entityType: 'sales_enquiry',
    entityId: row.id,
    metadata: { planInterest: value.planInterest, source: 'pricing' },
    ipHash: input.ipHash ?? null,
  });

  // The enquiry is already written. A failed notification must not lose it, so
  // the attempt is reported rather than thrown.
  let staffNotified = 0;
  let notificationFailed = false;
  try {
    staffNotified = await notifySalesStaff(db, {
      enquiryId: row.id,
      planInterest: value.planInterest,
      organisationName: value.organisationName ?? null,
      now,
    });
  } catch {
    notificationFailed = true;
    await recordAuditEvent(db, {
      actorType: 'system',
      action: 'sales.enquiry.notification_failed',
      entityType: 'sales_enquiry',
      entityId: row.id,
      metadata: { reason: 'notification_write_failed' },
    });
  }

  return { ok: true, id: row.id, staffNotified, notificationFailed };
}

/**
 * In-app notification to every staff member who may work the sales inbox.
 *
 * Idempotent at the database level: a partial unique index on
 * `(user_id, entity_id)` for this notification type means a second attempt for
 * the same enquiry writes nothing rather than a duplicate. There is no email
 * provider in this build, so nothing here claims an email was sent.
 */
export async function notifySalesStaff(
  db: AppDatabase,
  input: {
    enquiryId: string;
    planInterest: string;
    organisationName: string | null;
    now?: Date;
  },
): Promise<number> {
  const staff = await db
    .select({ id: users.id, platformRole: users.platformRole })
    .from(users)
    .where(
      and(
        eq(users.status, 'active'),
        inArray(users.platformRole, ['owner', 'admin']),
        sql`${users.deletedAt} is null`,
      ),
    );

  const recipients = staff
    .filter((row) => canPlatform(row.platformRole, SALES_INBOX_PERMISSION))
    .map((row) => row.id);
  if (recipients.length === 0) return 0;

  const who = input.organisationName ? ` from ${input.organisationName}` : '';
  // Rows actually written, not recipients considered: a repeat is absorbed by
  // the uniqueness rule and must not be reported as a fresh notification.
  return notifyMany(db, recipients, {
    type: NOTIFICATION_TYPES.salesEnquiryReceived,
    title: `New sales enquiry${who}`,
    body: `Plan interest: ${input.planInterest}. Open the sales inbox to review it.`,
    entityType: 'sales_enquiry',
    entityId: input.enquiryId,
    now: input.now,
  });
}

/** How long an unnotified enquiry is still worth telling staff about. */
export const SALES_NOTIFICATION_RETRY_DAYS = 7;
/** A notification is only retried once the original attempt has had its chance. */
export const SALES_NOTIFICATION_GRACE_MINUTES = 15;

export type SalesNotificationRetryReport = {
  /** Enquiries examined because no staff notification exists for them. */
  examined: number;
  /** Enquiries that gained at least one notification in this pass. */
  notified: number;
  /** Enquiries where the retry wrote nothing, or failed. */
  failed: number;
};

/**
 * Re-attempts the staff notification for an enquiry that has none.
 *
 * The enquiry row is the durable record of intent: if the process stopped
 * between storing the enquiry and telling staff, the enquiry is still there and
 * this sweep closes the gap. Nothing is invented — an enquiry with no
 * notification gets one, and the insert is unique per (person, enquiry) so a
 * run that overlaps another writes nothing twice.
 *
 * An enquiry somebody has already worked (any event beyond `created`) is left
 * alone: the inbox is the authoritative record and a late notification about
 * work already done is noise.
 */
export async function retrySalesEnquiryNotifications(
  db: AppDatabase,
  options: { now?: Date; limit?: number; graceMinutes?: number } = {},
): Promise<SalesNotificationRetryReport> {
  const now = options.now ?? new Date();
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100);
  const graceMinutes = options.graceMinutes ?? SALES_NOTIFICATION_GRACE_MINUTES;
  const cutoff = new Date(now.getTime() - graceMinutes * 60 * 1000);
  const oldest = new Date(now.getTime() - SALES_NOTIFICATION_RETRY_DAYS * 24 * 60 * 60 * 1000);

  const pending = await db
    .select({
      id: salesEnquiries.id,
      planInterest: salesEnquiries.planInterest,
      organisationName: salesEnquiries.organisationName,
    })
    .from(salesEnquiries)
    .where(
      and(
        lte(salesEnquiries.createdAt, cutoff),
        gte(salesEnquiries.createdAt, oldest),
        sql`not exists (
          select 1 from notifications
          where notifications.entity_type = 'sales_enquiry'
            and notifications.entity_id = ${salesEnquiries.id}
            and notifications.type = ${NOTIFICATION_TYPES.salesEnquiryReceived}
        )`,
        sql`not exists (
          select 1 from sales_enquiry_events
          where sales_enquiry_events.enquiry_id = ${salesEnquiries.id}
            and sales_enquiry_events.kind <> 'created'
        )`,
      ),
    )
    .orderBy(asc(salesEnquiries.createdAt))
    .limit(limit);

  const report: SalesNotificationRetryReport = {
    examined: pending.length,
    notified: 0,
    failed: 0,
  };

  for (const enquiry of pending) {
    try {
      const written = await notifySalesStaff(db, {
        enquiryId: enquiry.id,
        planInterest: enquiry.planInterest,
        organisationName: enquiry.organisationName,
        now,
      });
      if (written > 0) report.notified += 1;
      else report.failed += 1;
    } catch {
      report.failed += 1;
      await recordAuditEvent(db, {
        actorType: 'system',
        action: 'sales.enquiry.notification_failed',
        entityType: 'sales_enquiry',
        entityId: enquiry.id,
        metadata: { reason: 'notification_retry_failed' },
      });
    }
  }

  return report;
}

// ---------------------------------------------------------------------------
// Staff inbox
// ---------------------------------------------------------------------------

function assertInboxAccess(actor: Actor): void {
  if (!canPlatform(actor.platformRole, SALES_INBOX_PERMISSION)) {
    throw new AuthorisationError('The sales inbox is limited to sales staff.');
  }
}

/** Escapes LIKE metacharacters so a search for "100%" cannot scan the table. */
function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

export type EnquiryListItem = {
  id: string;
  name: string;
  email: string;
  organisationName: string | null;
  planInterest: string;
  status: SalesEnquiryStatus;
  assignedToUserId: string | null;
  assignedToName: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type EnquiryListResult = {
  rows: EnquiryListItem[];
  total: number;
  page: number;
  pageSize: number;
};

export const ENQUIRY_PAGE_SIZE = 20;

export async function listEnquiries(
  db: AppDatabase,
  input: {
    actor: Actor;
    status?: SalesEnquiryStatus | null;
    query?: string | null;
    assignedTo?: string | null;
    page?: number;
    pageSize?: number;
  },
): Promise<EnquiryListResult> {
  assertInboxAccess(input.actor);

  const pageSize = Math.min(Math.max(Math.trunc(input.pageSize ?? ENQUIRY_PAGE_SIZE), 1), 50);
  const page = Math.max(Math.trunc(input.page ?? 1), 1);
  const term = input.query?.trim() ?? '';

  const conditions: SQL[] = [];
  if (input.status) conditions.push(eq(salesEnquiries.status, input.status));
  if (input.assignedTo) conditions.push(eq(salesEnquiries.assignedToUserId, input.assignedTo));
  if (term.length > 0) {
    const pattern = likePattern(term);
    const match = or(
      ilike(salesEnquiries.name, pattern),
      ilike(salesEnquiries.email, pattern),
      ilike(salesEnquiries.organisationName, pattern),
    );
    if (match) conditions.push(match);
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const [countRow] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(salesEnquiries)
    .where(where);

  const rows = await db
    .select({
      id: salesEnquiries.id,
      name: salesEnquiries.name,
      email: salesEnquiries.email,
      organisationName: salesEnquiries.organisationName,
      planInterest: salesEnquiries.planInterest,
      status: salesEnquiries.status,
      assignedToUserId: salesEnquiries.assignedToUserId,
      assignedToName: users.displayName,
      createdAt: salesEnquiries.createdAt,
      updatedAt: salesEnquiries.updatedAt,
    })
    .from(salesEnquiries)
    .leftJoin(users, eq(users.id, salesEnquiries.assignedToUserId))
    .where(where)
    .orderBy(desc(salesEnquiries.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return { rows, total: Number(countRow?.total ?? 0), page, pageSize };
}

export type EnquiryNote = {
  id: string;
  body: string;
  authorUserId: string | null;
  authorName: string | null;
  createdAt: Date;
};

export type EnquiryEvent = {
  id: string;
  kind: string;
  actorUserId: string | null;
  actorName: string | null;
  fromStatus: SalesEnquiryStatus | null;
  toStatus: SalesEnquiryStatus | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
};

export type EnquiryDetail = {
  enquiry: typeof salesEnquiries.$inferSelect;
  assignedToName: string | null;
  notes: EnquiryNote[];
  events: EnquiryEvent[];
};

/**
 * One enquiry with its internal notes and history.
 *
 * Staff-only. Notes and events are read here and nowhere else; no
 * customer-facing route returns them.
 */
export async function loadEnquiry(
  db: AppDatabase,
  input: { actor: Actor; enquiryId: string },
): Promise<EnquiryDetail | null> {
  assertInboxAccess(input.actor);

  const [row] = await db
    .select({ enquiry: salesEnquiries, assignedToName: users.displayName })
    .from(salesEnquiries)
    .leftJoin(users, eq(users.id, salesEnquiries.assignedToUserId))
    .where(eq(salesEnquiries.id, input.enquiryId))
    .limit(1);

  if (!row) return null;

  const noteRows = await db
    .select({
      id: salesEnquiryNotes.id,
      body: salesEnquiryNotes.body,
      authorUserId: salesEnquiryNotes.authorUserId,
      authorName: users.displayName,
      createdAt: salesEnquiryNotes.createdAt,
    })
    .from(salesEnquiryNotes)
    .leftJoin(users, eq(users.id, salesEnquiryNotes.authorUserId))
    .where(eq(salesEnquiryNotes.enquiryId, input.enquiryId))
    .orderBy(desc(salesEnquiryNotes.createdAt))
    .limit(200);

  const eventRows = await db
    .select({
      id: salesEnquiryEvents.id,
      kind: salesEnquiryEvents.kind,
      actorUserId: salesEnquiryEvents.actorUserId,
      actorName: users.displayName,
      fromStatus: salesEnquiryEvents.fromStatus,
      toStatus: salesEnquiryEvents.toStatus,
      metadata: salesEnquiryEvents.metadata,
      createdAt: salesEnquiryEvents.createdAt,
    })
    .from(salesEnquiryEvents)
    .leftJoin(users, eq(users.id, salesEnquiryEvents.actorUserId))
    .where(eq(salesEnquiryEvents.enquiryId, input.enquiryId))
    .orderBy(desc(salesEnquiryEvents.createdAt))
    .limit(200);

  return {
    enquiry: row.enquiry,
    assignedToName: row.assignedToName,
    notes: noteRows,
    events: eventRows,
  };
}

export type EnquiryMutationResult =
  | { ok: true; notice: string }
  | { ok: false; code: 'forbidden' | 'not_found' | 'invalid' | 'conflict'; message: string };

async function recordEnquiryEvent(
  db: AppDatabase,
  input: {
    enquiryId: string;
    kind: 'assigned' | 'unassigned' | 'status_changed' | 'note_added';
    actorUserId: string;
    fromStatus?: SalesEnquiryStatus | null;
    toStatus?: SalesEnquiryStatus | null;
    noteId?: string | null;
    metadata?: Record<string, unknown>;
    now: Date;
  },
): Promise<void> {
  await db.insert(salesEnquiryEvents).values({
    enquiryId: input.enquiryId,
    kind: input.kind,
    actorUserId: input.actorUserId,
    fromStatus: input.fromStatus ?? null,
    toStatus: input.toStatus ?? null,
    noteId: input.noteId ?? null,
    metadata: input.metadata ?? {},
    createdAt: input.now,
  });
}

/** Moves an enquiry through its lifecycle, recording history and an audit event. */
export async function changeEnquiryStatus(
  db: AppDatabase,
  input: {
    actor: Actor;
    enquiryId: string;
    status: SalesEnquiryStatus;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<EnquiryMutationResult> {
  if (!canPlatform(input.actor.platformRole, SALES_INBOX_PERMISSION)) {
    return { ok: false, code: 'forbidden', message: 'You cannot change sales enquiries.' };
  }

  const now = input.now ?? new Date();
  const [current] = await db
    .select({ id: salesEnquiries.id, status: salesEnquiries.status })
    .from(salesEnquiries)
    .where(eq(salesEnquiries.id, input.enquiryId))
    .limit(1);

  if (!current) return { ok: false, code: 'not_found', message: 'That enquiry no longer exists.' };

  if (!canTransition(current.status, input.status)) {
    const from = SALES_ENQUIRY_STATUS_LABELS[current.status].toLowerCase();
    const to = SALES_ENQUIRY_STATUS_LABELS[input.status].toLowerCase();
    return {
      ok: false,
      code: 'conflict',
      message: `An enquiry that is ${from} cannot move to ${to}.`,
    };
  }

  await db.transaction(async (tx) => {
    // The status is part of the predicate, so two simultaneous changes cannot
    // both apply and write contradictory history.
    const updated = await tx
      .update(salesEnquiries)
      .set({ status: input.status, updatedAt: now })
      .where(and(eq(salesEnquiries.id, input.enquiryId), eq(salesEnquiries.status, current.status)))
      .returning({ id: salesEnquiries.id });

    if (updated.length === 0) throw new Error('enquiry_status_conflict');

    await recordEnquiryEvent(tx as unknown as AppDatabase, {
      enquiryId: input.enquiryId,
      kind: 'status_changed',
      actorUserId: input.actor.userId,
      fromStatus: current.status,
      toStatus: input.status,
      now,
    });

    await recordAuditEvent(tx as unknown as AppDatabase, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'sales.enquiry.status_changed',
      entityType: 'sales_enquiry',
      entityId: input.enquiryId,
      metadata: { from: current.status, to: input.status },
      ipHash: input.ipHash ?? null,
    });
  });

  return {
    ok: true,
    notice: `Moved from ${SALES_ENQUIRY_STATUS_LABELS[current.status]} to ${
      SALES_ENQUIRY_STATUS_LABELS[input.status]
    }.`,
  };
}

/**
 * Assigns the follow-up to a staff member, or clears it with `assigneeUserId: null`.
 * The assignee must hold the inbox permission, so an enquiry cannot be handed to
 * somebody who cannot open it.
 */
export async function assignEnquiry(
  db: AppDatabase,
  input: {
    actor: Actor;
    enquiryId: string;
    assigneeUserId: string | null;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<EnquiryMutationResult> {
  if (!canPlatform(input.actor.platformRole, SALES_INBOX_PERMISSION)) {
    return { ok: false, code: 'forbidden', message: 'You cannot assign sales enquiries.' };
  }

  const now = input.now ?? new Date();

  let assigneeName: string | null = null;
  if (input.assigneeUserId) {
    const [assignee] = await db
      .select({ id: users.id, name: users.displayName, role: users.platformRole })
      .from(users)
      .where(and(eq(users.id, input.assigneeUserId), eq(users.status, 'active')))
      .limit(1);

    if (!assignee || !canPlatform(assignee.role, SALES_INBOX_PERMISSION)) {
      return { ok: false, code: 'invalid', message: 'That person cannot work the sales inbox.' };
    }
    assigneeName = assignee.name;
  }

  const [updated] = await db
    .update(salesEnquiries)
    .set({ assignedToUserId: input.assigneeUserId, updatedAt: now })
    .where(eq(salesEnquiries.id, input.enquiryId))
    .returning({ id: salesEnquiries.id });

  if (!updated) return { ok: false, code: 'not_found', message: 'That enquiry no longer exists.' };

  await recordEnquiryEvent(db, {
    enquiryId: input.enquiryId,
    kind: input.assigneeUserId ? 'assigned' : 'unassigned',
    actorUserId: input.actor.userId,
    metadata: input.assigneeUserId ? { assigneeUserId: input.assigneeUserId } : {},
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: input.assigneeUserId ? 'sales.enquiry.assigned' : 'sales.enquiry.unassigned',
    entityType: 'sales_enquiry',
    entityId: input.enquiryId,
    metadata: { assigneeUserId: input.assigneeUserId },
    ipHash: input.ipHash ?? null,
  });

  return {
    ok: true,
    notice: assigneeName ? `Assigned to ${assigneeName}.` : 'Assignment cleared.',
  };
}

const noteSchema = z.string().trim().min(1, 'Write a note.').max(4_000);

/** Adds an internal note. Never returned by any customer-facing query. */
export async function addEnquiryNote(
  db: AppDatabase,
  input: {
    actor: Actor;
    enquiryId: string;
    body: string;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<EnquiryMutationResult> {
  if (!canPlatform(input.actor.platformRole, SALES_INBOX_PERMISSION)) {
    return { ok: false, code: 'forbidden', message: 'You cannot annotate sales enquiries.' };
  }

  const parsed = noteSchema.safeParse(input.body);
  if (!parsed.success) {
    return { ok: false, code: 'invalid', message: 'Write a note of up to 4,000 characters.' };
  }

  const now = input.now ?? new Date();
  const [enquiry] = await db
    .select({ id: salesEnquiries.id })
    .from(salesEnquiries)
    .where(eq(salesEnquiries.id, input.enquiryId))
    .limit(1);
  if (!enquiry) return { ok: false, code: 'not_found', message: 'That enquiry no longer exists.' };

  await db.transaction(async (tx) => {
    const [note] = await tx
      .insert(salesEnquiryNotes)
      .values({
        enquiryId: input.enquiryId,
        authorUserId: input.actor.userId,
        body: parsed.data,
        createdAt: now,
      })
      .returning({ id: salesEnquiryNotes.id });

    await tx
      .update(salesEnquiries)
      .set({ updatedAt: now })
      .where(eq(salesEnquiries.id, input.enquiryId));

    await recordEnquiryEvent(tx as unknown as AppDatabase, {
      enquiryId: input.enquiryId,
      kind: 'note_added',
      actorUserId: input.actor.userId,
      noteId: note?.id ?? null,
      now,
    });

    await recordAuditEvent(tx as unknown as AppDatabase, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'sales.enquiry.note_added',
      entityType: 'sales_enquiry',
      entityId: input.enquiryId,
      // The note body is deliberately not copied into the audit log.
      metadata: { noteId: note?.id ?? null },
      ipHash: input.ipHash ?? null,
    });
  });

  return { ok: true, notice: 'Note added. It is visible to staff only.' };
}

/** Staff who may be assigned an enquiry. */
export async function listSalesStaff(
  db: AppDatabase,
  actor: Actor,
): Promise<Array<{ id: string; name: string }>> {
  assertInboxAccess(actor);
  const rows = await db
    .select({ id: users.id, name: users.displayName, role: users.platformRole })
    .from(users)
    .where(
      and(
        eq(users.status, 'active'),
        inArray(users.platformRole, ['owner', 'admin']),
        sql`${users.deletedAt} is null`,
      ),
    )
    .orderBy(users.displayName);

  return rows
    .filter((row) => canPlatform(row.role, SALES_INBOX_PERMISSION))
    .map((row) => ({ id: row.id, name: row.name }));
}

/** Counts by status for the inbox header. One bounded aggregate query. */
export async function enquiryCounts(
  db: AppDatabase,
  actor: Actor,
): Promise<Record<SalesEnquiryStatus, number>> {
  assertInboxAccess(actor);
  const rows = await db
    .select({ status: salesEnquiries.status, total: sql<number>`count(*)::int` })
    .from(salesEnquiries)
    .groupBy(salesEnquiries.status);

  const counts = Object.fromEntries(SALES_ENQUIRY_STATUSES.map((s) => [s, 0])) as Record<
    SalesEnquiryStatus,
    number
  >;
  for (const row of rows) counts[row.status] = Number(row.total);
  return counts;
}
