import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { hashPassword } from '@/modules/identity/password';
import type { Actor } from '@/modules/identity/permissions';
import { AuthorisationError } from '@/modules/identity/permissions';
import {
  SALES_ENQUIRY_STATUS_LABELS,
  addEnquiryNote,
  allowedTransitions,
  assignEnquiry,
  canTransition,
  changeEnquiryStatus,
  enquiryCounts,
  listEnquiries,
  listSalesStaff,
  loadEnquiry,
  notifySalesStaff,
  retrySalesEnquiryNotifications,
  submitSalesEnquiry,
} from '@/modules/billing/enquiries';
import {
  auditEvents,
  notifications,
  organisationMembers,
  salesEnquiries,
  salesEnquiryEvents,
  salesEnquiryNotes,
  users,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { createTestDatabase } from './support';

const NOW = new Date('2026-04-02T09:00:00.000Z');

let client: PGlite;
let db: AppDatabase;
let counter = 0;

function next(prefix: string): string {
  counter += 1;
  return `${prefix}-${counter}`;
}

async function createUser(
  displayName: string,
  options: { platformRole?: Actor['platformRole']; status?: 'active' | 'invited' } = {},
): Promise<string> {
  const [row] = await db
    .insert(users)
    .values({
      email: `${next('sales')}@example.test`,
      displayName,
      passwordHash: await hashPassword('a long enough passphrase'),
      status: options.status ?? 'active',
      platformRole: options.platformRole ?? 'member',
      emailVerifiedAt: NOW,
    })
    .returning({ id: users.id });
  if (!row) throw new Error('fixture user was not created');
  return row.id;
}

async function actorFor(
  userId: string,
  platformRole: Actor['platformRole'] = 'member',
): Promise<Actor> {
  const memberships = await db
    .select({
      organisationId: organisationMembers.organisationId,
      role: organisationMembers.role,
      status: organisationMembers.status,
    })
    .from(organisationMembers)
    .where(eq(organisationMembers.userId, userId));
  return { userId, platformRole, memberships };
}

async function staffActor(): Promise<Actor> {
  const userId = await createUser('Sales Owner', { platformRole: 'owner' });
  return actorFor(userId, 'owner');
}

/**
 * Each submission uses its own address hash so the per-address rate limit does
 * not leak between tests. The rate-limit test opts into a shared hash.
 */
async function submit(raw: Record<string, unknown> = {}, options: { ipHash?: string } = {}) {
  return submitSalesEnquiry(db, {
    raw: {
      name: 'Ada Obi',
      email: 'ada@example.test',
      organisationName: 'Ada Health',
      countryCode: 'ng',
      organisationType: 'hospital',
      planInterest: 'business',
      seats: '12',
      message: 'We need shared workspaces for three sites.',
      ...raw,
    },
    ipHash: options.ipHash ?? next('ip'),
    now: NOW,
  });
}

beforeAll(async () => {
  const created = await createTestDatabase();
  client = created.client;
  db = created.db;
});

afterAll(async () => {
  await client.close();
});

describe('public submission', () => {
  it('stores the enquiry, its first event and an audit row', async () => {
    const outcome = await submit();
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const [row] = await db
      .select()
      .from(salesEnquiries)
      .where(eq(salesEnquiries.id, outcome.id))
      .limit(1);
    expect(row?.email).toBe('ada@example.test');
    expect(row?.countryCode).toBe('NG');
    expect(row?.seats).toBe(12);
    expect(row?.status).toBe('new');

    const events = await db
      .select()
      .from(salesEnquiryEvents)
      .where(eq(salesEnquiryEvents.enquiryId, outcome.id));
    expect(events.map((event) => event.kind)).toEqual(['created']);

    const audit = await db.select().from(auditEvents).where(eq(auditEvents.entityId, outcome.id));
    expect(audit.some((event) => event.action === 'sales.enquiry.created')).toBe(true);
  });

  it('rejects a malformed submission with field errors and writes nothing', async () => {
    const outcome = await submit({ email: 'not-an-email', name: 'A' });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.code).toBe('validation');
    if (outcome.code !== 'validation') return;
    expect(outcome.fieldErrors.email?.length).toBeGreaterThan(0);
    expect(outcome.fieldErrors.name?.length).toBeGreaterThan(0);
  });

  it('rate-limits repeated submissions from one address', async () => {
    const outcomes = [];
    for (let index = 0; index < 5; index += 1) {
      outcomes.push(
        await submit({ email: `burst-${index}@example.test` }, { ipHash: 'burst-address' }),
      );
    }
    const limited = outcomes.filter((outcome) => !outcome.ok && outcome.code === 'rate_limited');
    expect(limited.length).toBeGreaterThan(0);
  });

  it('notifies every staff member once per enquiry', async () => {
    const ownerId = await createUser('Inbox Owner', { platformRole: 'owner' });
    const adminId = await createUser('Inbox Admin', { platformRole: 'admin' });
    const memberId = await createUser('Ordinary Member', { platformRole: 'member' });

    const outcome = await submit({ email: 'notify@example.test' });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.staffNotified).toBeGreaterThanOrEqual(2);
    expect(outcome.notificationFailed).toBe(false);

    const rows = await db
      .select({ userId: notifications.userId })
      .from(notifications)
      .where(eq(notifications.entityId, outcome.id));
    const recipients = rows.map((row) => row.userId);
    expect(recipients).toContain(ownerId);
    expect(recipients).toContain(adminId);
    expect(recipients).not.toContain(memberId);

    // A retry (a double submit or a replayed notification) adds nothing.
    const before = recipients.length;
    await notifySalesStaff(db, {
      enquiryId: outcome.id,
      planInterest: 'business',
      organisationName: 'Ada Health',
      now: NOW,
    });
    const after = await db
      .select({ userId: notifications.userId })
      .from(notifications)
      .where(eq(notifications.entityId, outcome.id));
    expect(after.length).toBe(before);
  });
});

describe('notification reliability', () => {
  /** An enquiry written straight to the table, as if the process died before notifying. */
  async function unannouncedEnquiry(input: {
    email: string;
    message?: string;
    createdAt: Date;
  }): Promise<string> {
    const [row] = await db
      .insert(salesEnquiries)
      .values({
        name: 'Silent Enquiry',
        email: input.email,
        organisationName: 'Silent Health',
        planInterest: 'pro',
        message: input.message ?? 'Our finance team needs a single workspace.',
        source: 'pricing',
        createdAt: input.createdAt,
        updatedAt: input.createdAt,
      })
      .returning({ id: salesEnquiries.id });
    await db.insert(salesEnquiryEvents).values({
      enquiryId: row!.id,
      kind: 'created',
      toStatus: 'new',
      createdAt: input.createdAt,
    });
    return row!.id;
  }

  it('reports the rows it wrote, not the recipients it considered', async () => {
    await createUser('Count Owner', { platformRole: 'owner' });
    const enquiryId = await unannouncedEnquiry({ email: 'count@example.test', createdAt: NOW });

    const first = await notifySalesStaff(db, {
      enquiryId,
      planInterest: 'business',
      organisationName: 'Ada Health',
      now: NOW,
    });
    expect(first).toBeGreaterThan(0);

    // The uniqueness rule absorbs the repeat, and the count says so.
    const second = await notifySalesStaff(db, {
      enquiryId,
      planInterest: 'business',
      organisationName: 'Ada Health',
      now: NOW,
    });
    expect(second).toBe(0);
  });

  it('re-attempts the notification for an enquiry that never got one', async () => {
    const ownerId = await createUser('Sweep Owner', { platformRole: 'owner' });
    const enquiryId = await unannouncedEnquiry({
      email: 'silent@example.test',
      createdAt: new Date(NOW.getTime() - 60 * 60 * 1000),
    });

    const first = await retrySalesEnquiryNotifications(db, { now: NOW });
    expect(first.examined).toBeGreaterThanOrEqual(1);
    expect(first.notified).toBeGreaterThanOrEqual(1);

    const rows = await db
      .select({ userId: notifications.userId })
      .from(notifications)
      .where(eq(notifications.entityId, enquiryId));
    expect(rows.map((row) => row.userId)).toContain(ownerId);

    // The sweep is idempotent: a second pass has nothing left to do.
    const second = await retrySalesEnquiryNotifications(db, { now: NOW });
    const stillPending = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(eq(notifications.entityId, enquiryId));
    expect(stillPending).toHaveLength(rows.length);
    expect(second.notified).toBeLessThanOrEqual(first.notified);
  });

  it('leaves an enquiry somebody has already worked alone', async () => {
    const ownerId = await createUser('Quiet Owner', { platformRole: 'owner' });
    const enquiryId = await unannouncedEnquiry({
      email: 'worked@example.test',
      createdAt: new Date(NOW.getTime() - 60 * 60 * 1000),
    });
    await db.insert(salesEnquiryEvents).values({
      enquiryId,
      kind: 'status_changed',
      fromStatus: 'new',
      toStatus: 'contacted',
      actorUserId: ownerId,
      createdAt: new Date(NOW.getTime() - 30 * 60 * 1000),
    });

    await retrySalesEnquiryNotifications(db, { now: NOW });

    const rows = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(eq(notifications.entityId, enquiryId));
    expect(rows).toHaveLength(0);
  });

  it('waits out the grace period before retrying', async () => {
    await createUser('Patient Owner', { platformRole: 'owner' });
    const enquiryId = await unannouncedEnquiry({
      email: 'fresh@example.test',
      createdAt: new Date(NOW.getTime() - 60 * 1000),
    });

    await retrySalesEnquiryNotifications(db, { now: NOW });

    const rows = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(eq(notifications.entityId, enquiryId));
    expect(rows).toHaveLength(0);
  });

  it('never copies the enquiry message or address into the notification', async () => {
    await createUser('Privacy Owner', { platformRole: 'owner' });
    const message = 'Reach me on 0803 000 0000 about the Lagos pilot.';
    const enquiryId = await unannouncedEnquiry({
      email: 'private.sender@example.test',
      message,
      createdAt: new Date(NOW.getTime() - 60 * 60 * 1000),
    });

    await retrySalesEnquiryNotifications(db, { now: NOW });

    const [row] = await db
      .select({ title: notifications.title, body: notifications.body })
      .from(notifications)
      .where(eq(notifications.entityId, enquiryId))
      .limit(1);
    expect(row?.title).toContain('Silent Health');
    expect(row?.body).toContain('pro');
    expect(row?.body ?? '').not.toContain(message);
    expect(row?.body ?? '').not.toContain('private.sender@example.test');
  });
});

describe('staff inbox access', () => {
  it('refuses an ordinary member', async () => {
    const userId = await createUser('Plain Member');
    const actor = await actorFor(userId);
    await expect(listEnquiries(db, { actor })).rejects.toBeInstanceOf(AuthorisationError);
    await expect(enquiryCounts(db, actor)).rejects.toBeInstanceOf(AuthorisationError);
  });

  it('lists, filters and paginates', async () => {
    const actor = await staffActor();
    const result = await listEnquiries(db, { actor, pageSize: 2, page: 1 });
    expect(result.pageSize).toBe(2);
    expect(result.rows.length).toBeLessThanOrEqual(2);

    const search = await listEnquiries(db, { actor, query: 'ada@example.test' });
    expect(search.rows.every((row) => row.email.includes('ada'))).toBe(true);

    // A wildcard in the search term is data, not a pattern.
    const wildcard = await listEnquiries(db, { actor, query: '%' });
    expect(wildcard.total).toBe(0);

    const oversized = await listEnquiries(db, { actor, pageSize: 5_000 });
    expect(oversized.pageSize).toBe(50);
  });

  it('offers only staff who can open the inbox as assignees', async () => {
    const actor = await staffActor();
    const staff = await listSalesStaff(db, actor);
    expect(staff.length).toBeGreaterThan(0);
    const ids = staff.map((person) => person.id);
    const [ordinary] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.platformRole, 'member'))
      .limit(1);
    if (ordinary) expect(ids).not.toContain(ordinary.id);
  });
});

describe('lifecycle', () => {
  it('accepts only defined moves', () => {
    expect(canTransition('new', 'reviewing')).toBe(true);
    expect(canTransition('new', 'converted')).toBe(false);
    expect(canTransition('qualified', 'converted')).toBe(true);
    expect(canTransition('converted', 'reviewing')).toBe(false);
    expect(allowedTransitions('declined')).toContain('reviewing');
  });

  it('records a status change with history and an audit row', async () => {
    const actor = await staffActor();
    const outcome = await submit({ email: 'lifecycle@example.test' });
    if (!outcome.ok) throw new Error('fixture enquiry missing');

    const moved = await changeEnquiryStatus(db, {
      actor,
      enquiryId: outcome.id,
      status: 'reviewing',
      now: NOW,
    });
    expect(moved.ok).toBe(true);
    expect(moved.ok && moved.notice).toContain('Reviewing');

    const [row] = await db
      .select({ status: salesEnquiries.status })
      .from(salesEnquiries)
      .where(eq(salesEnquiries.id, outcome.id));
    expect(row?.status).toBe('reviewing');

    const events = await db
      .select()
      .from(salesEnquiryEvents)
      .where(eq(salesEnquiryEvents.enquiryId, outcome.id));
    const change = events.find((event) => event.kind === 'status_changed');
    expect(change?.fromStatus).toBe('new');
    expect(change?.toStatus).toBe('reviewing');
    expect(change?.actorUserId).toBe(actor.userId);

    const audit = await db.select().from(auditEvents).where(eq(auditEvents.entityId, outcome.id));
    expect(audit.some((event) => event.action === 'sales.enquiry.status_changed')).toBe(true);
  });

  it('refuses an undefined move and leaves the record untouched', async () => {
    const actor = await staffActor();
    const outcome = await submit({ email: 'refused@example.test' });
    if (!outcome.ok) throw new Error('fixture enquiry missing');

    const result = await changeEnquiryStatus(db, {
      actor,
      enquiryId: outcome.id,
      status: 'converted',
      now: NOW,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('conflict');

    const [row] = await db
      .select({ status: salesEnquiries.status })
      .from(salesEnquiries)
      .where(eq(salesEnquiries.id, outcome.id));
    expect(row?.status).toBe('new');
  });

  it('refuses a change from somebody without the permission', async () => {
    const userId = await createUser('Not Sales');
    const actor = await actorFor(userId);
    const outcome = await submit({ email: 'noperm@example.test' });
    if (!outcome.ok) throw new Error('fixture enquiry missing');

    const result = await changeEnquiryStatus(db, {
      actor,
      enquiryId: outcome.id,
      status: 'reviewing',
      now: NOW,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('forbidden');
  });

  it('assigns only to staff and clears cleanly', async () => {
    const actor = await staffActor();
    const outcome = await submit({ email: 'assign@example.test' });
    if (!outcome.ok) throw new Error('fixture enquiry missing');

    const ordinaryId = await createUser('Cannot Be Assigned');
    const rejected = await assignEnquiry(db, {
      actor,
      enquiryId: outcome.id,
      assigneeUserId: ordinaryId,
      now: NOW,
    });
    expect(rejected.ok).toBe(false);

    const accepted = await assignEnquiry(db, {
      actor,
      enquiryId: outcome.id,
      assigneeUserId: actor.userId,
      now: NOW,
    });
    expect(accepted.ok).toBe(true);

    const [row] = await db
      .select({ assignedToUserId: salesEnquiries.assignedToUserId })
      .from(salesEnquiries)
      .where(eq(salesEnquiries.id, outcome.id));
    expect(row?.assignedToUserId).toBe(actor.userId);

    const cleared = await assignEnquiry(db, {
      actor,
      enquiryId: outcome.id,
      assigneeUserId: null,
      now: NOW,
    });
    expect(cleared.ok).toBe(true);

    const events = await db
      .select()
      .from(salesEnquiryEvents)
      .where(eq(salesEnquiryEvents.enquiryId, outcome.id));
    expect(events.map((event) => event.kind)).toEqual(
      expect.arrayContaining(['assigned', 'unassigned']),
    );
  });

  it('stores notes without copying them into the audit log', async () => {
    const actor = await staffActor();
    const outcome = await submit({ email: 'notes@example.test' });
    if (!outcome.ok) throw new Error('fixture enquiry missing');

    const result = await addEnquiryNote(db, {
      actor,
      enquiryId: outcome.id,
      body: 'Called on Tuesday; wants a quote for 12 seats.',
      now: NOW,
    });
    expect(result.ok).toBe(true);

    const detail = await loadEnquiry(db, { actor, enquiryId: outcome.id });
    expect(detail?.notes[0]?.body).toContain('12 seats');
    expect(detail?.notes[0]?.authorName).toBe('Sales Owner');

    const audit = await db.select().from(auditEvents).where(eq(auditEvents.entityId, outcome.id));
    const noteEvent = audit.find((event) => event.action === 'sales.enquiry.note_added');
    expect(noteEvent).toBeDefined();
    expect(JSON.stringify(noteEvent?.metadata)).not.toContain('12 seats');
  });

  it('rejects an empty note', async () => {
    const actor = await staffActor();
    const outcome = await submit({ email: 'emptynote@example.test' });
    if (!outcome.ok) throw new Error('fixture enquiry missing');

    const result = await addEnquiryNote(db, {
      actor,
      enquiryId: outcome.id,
      body: '   ',
      now: NOW,
    });
    expect(result.ok).toBe(false);
    const notes = await db
      .select()
      .from(salesEnquiryNotes)
      .where(eq(salesEnquiryNotes.enquiryId, outcome.id));
    expect(notes.length).toBe(0);
  });

  it('returns null for an enquiry that does not exist', async () => {
    const actor = await staffActor();
    const detail = await loadEnquiry(db, {
      actor,
      enquiryId: '00000000-0000-4000-8000-000000000000',
    });
    expect(detail).toBeNull();
  });

  it('labels every status', () => {
    for (const [status, label] of Object.entries(SALES_ENQUIRY_STATUS_LABELS)) {
      expect(label.length).toBeGreaterThan(0);
      expect(status).toBe(status.toLowerCase());
    }
  });
});
