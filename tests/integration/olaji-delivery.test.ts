import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditEvents,
  notifications,
  riskFindings,
  securityAlertActivity,
  securityAlerts,
  securityCaseActivity,
  securityCases,
  securityChannels,
  securityDeliveries,
  securityDeliveryReceipts,
  securityDestinations,
  securityEventProcessing,
  securityEvents,
  securityOnCallEntries,
  securityPolicies,
  users,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import type { Actor } from '@/modules/identity/permissions';
import {
  acknowledgeAlert,
  deliverAlert,
  escalateAlert,
  raiseAlertForFinding,
} from '@/modules/olaji/alert-workflow';
import { configureChannel } from '@/modules/olaji/channels/admin';
import {
  cancelPendingDeliveries,
  describeChannels,
  recoverStaleClaims,
  resolveChannelRecipients,
  sendDueDeliveries,
  sendTestDelivery,
} from '@/modules/olaji/channels/delivery';
import {
  confirmDestination,
  hashCode,
  maskDestination,
  setDestination,
} from '@/modules/olaji/channels/destinations';
import {
  listCurrentEscalations,
  listOnCallRoster,
  setOnCallEntry,
} from '@/modules/olaji/channels/on-call';
import { applyReceipt } from '@/modules/olaji/channels/receipts';
import { createTestDatabase } from './support';

/**
 * OLAJI Prompt 5: outbound delivery against a real database.
 *
 * The provider is the development stub, so the whole pipeline runs — planning,
 * claiming, retrying, dead-lettering, receipts — without a network or an account.
 * Nothing here asserts that a person received anything: the assertions stop at
 * what the provider returned.
 */

let db: AppDatabase;
let close: () => Promise<void>;
let counter = 0;

const ENV = {
  NODE_ENV: 'test',
  SECURITY_NOTIFY_EMAIL_PROVIDER: 'stub',
  SECURITY_NOTIFY_SMS_PROVIDER: 'stub',
  SECURITY_NOTIFY_PAGER_PROVIDER: 'stub',
  NEXT_PUBLIC_APP_URL: 'https://caravan.test',
};

const SAVED_ENV = { ...process.env };

/**
 * The suite passes one explicit instant to every call that reads a clock.
 * Alert routing defers non-urgent messages during Lagos quiet hours
 * (22:00–06:00), so a test written against `new Date()` passed in the afternoon
 * and failed after 22:00 local time. 12:00 UTC is 13:00 in Lagos.
 */
const NOON_UTC = new Date('2026-03-02T12:00:00Z');

function at(minutes = 0): Date {
  return new Date(NOON_UTC.getTime() + minutes * 60 * 1000);
}

function key(label = 'event'): string {
  counter += 1;
  return `test:${label}:${counter}`;
}

async function makeUser(
  label: string,
  platformRole: 'member' | 'admin' | 'owner' = 'admin',
): Promise<string> {
  counter += 1;
  const [row] = await db
    .insert(users)
    .values({
      email: `${label}+${counter}@test.dev`,
      displayName: label,
      status: 'active',
      platformRole,
    })
    .returning({ id: users.id });
  return row!.id;
}

function adminActor(userId: string): Actor {
  return { userId, platformRole: 'admin', memberships: [] };
}

/** An email channel that is switched on and has passed a test. */
async function verifiedEmailChannel(): Promise<void> {
  await db
    .insert(securityChannels)
    .values({
      channel: 'email',
      enabled: true,
      provider: 'stub',
      senderIdentity: 'security@caravan.test',
      reason: 'Fixture channel for the delivery test suite.',
      lastVerifiedAt: new Date('2026-03-01T09:00:00Z'),
    })
    .onConflictDoUpdate({
      target: securityChannels.channel,
      set: {
        enabled: true,
        provider: 'stub',
        senderIdentity: 'security@caravan.test',
        reason: 'Fixture channel for the delivery test suite.',
        lastVerifiedAt: new Date('2026-03-01T09:00:00Z'),
        lastDeliveryError: null,
      },
    });
}

async function verifiedDestination(userId: string, channel: 'email' | 'sms' | 'pager') {
  const value =
    channel === 'email'
      ? `reviewer-${userId.slice(0, 6)}@test.dev`
      : channel === 'sms'
        ? '+2348012345678'
        : 'a'.repeat(32);

  await db
    .insert(securityDestinations)
    .values({ userId, channel, destination: value, verifiedAt: new Date() })
    .onConflictDoUpdate({
      target: [securityDestinations.userId, securityDestinations.channel],
      set: { destination: value, verifiedAt: new Date() },
    });

  return value;
}

async function raise(input: {
  level?: 'low' | 'medium' | 'high' | 'critical';
  subjectUserId?: string | null;
  now?: Date;
}): Promise<{ id: string; reference: string }> {
  counter += 1;
  const [finding] = await db
    .insert(riskFindings)
    .values({
      findingKey: key('finding'),
      signalType: 'repeated_failed_sign_in',
      level: input.level ?? 'high',
      severity: 3,
      confidence: 70,
      explanation:
        'Twelve failed sign-in attempts were recorded against one account inside ten minutes, from the same address.',
      subjectUserId: input.subjectUserId ?? null,
      policyKey: 'olaji.repeated_failed_sign_in',
      policyVersion: 1,
      evaluatedAt: new Date(),
    })
    .returning({ id: riskFindings.id });

  const raised = await raiseAlertForFinding(db, {
    findingId: finding!.id,
    signalType: 'repeated_failed_sign_in',
    category: 'identity',
    level: input.level ?? 'high',
    severity: 3,
    confidence: 70,
    subjectUserId: input.subjectUserId ?? null,
    caseOpen: false,
    now: input.now ?? at(),
  });

  return { id: raised!.id, reference: raised!.reference };
}

beforeAll(async () => {
  const created = await createTestDatabase();
  db = created.db;
  close = async () => {
    await created.client.close();
  };
  // The pipeline reads process.env by default, exactly as it does in production.
  Object.assign(process.env, ENV);
});

afterAll(async () => {
  process.env = { ...SAVED_ENV };
  await close();
});

beforeEach(async () => {
  await db.update(users).set({ platformRole: 'member', status: 'active' });
  await db.delete(securityDeliveryReceipts);
  await db.delete(securityDeliveries);
  await db.delete(securityOnCallEntries);
  await db.delete(securityDestinations);
  await db.delete(securityChannels);
  await db.delete(securityAlertActivity);
  await db.delete(securityAlerts);
  await db.delete(securityCaseActivity);
  await db.delete(riskFindings);
  await db.delete(securityCases);
  await db.delete(securityEventProcessing);
  await db.delete(securityEvents);
  await db.delete(securityPolicies);
  await db.delete(notifications);
  await db.delete(auditEvents);
});

afterEach(() => {
  Object.assign(process.env, ENV);
});

describe('planning outbound messages', () => {
  it('plans nothing when the channel is not verified', async () => {
    const reviewer = await makeUser('reviewer');
    await verifiedDestination(reviewer, 'email');
    await db.insert(securityChannels).values({
      channel: 'email',
      enabled: true,
      provider: 'stub',
      reason: 'Switched on but never tested.',
    });

    const alert = await raise({ level: 'high' });
    const outcome = await deliverAlert(db, { alertId: alert.id, now: at() });

    expect(outcome).toEqual({ status: 'delivered', recipients: 1, outbound: 0 });
    expect(await db.select().from(securityDeliveries)).toHaveLength(0);

    const email = (await describeChannels(db, ENV)).find((entry) => entry.channel === 'email');
    expect(email?.status).toBe('configured_unverified');
  });

  it('plans one email row for a verified channel and a confirmed destination', async () => {
    const reviewer = await makeUser('reviewer');
    await verifiedEmailChannel();
    const destination = await verifiedDestination(reviewer, 'email');

    const alert = await raise({ level: 'high' });
    const outcome = await deliverAlert(db, { alertId: alert.id, now: at() });

    expect(outcome).toMatchObject({ status: 'delivered', outbound: 1 });

    const [row] = await db.select().from(securityDeliveries);
    expect(row?.channel).toBe('email');
    expect(row?.state).toBe('queued');
    expect(row?.destination).toBe(destination);
    expect(row?.generation).toBe(1);
    expect(row?.idempotencyKey).toBe(`alert:${alert.id}:email:1:${reviewer}`);
  });

  it('never plans a message to the person the finding is about', async () => {
    const subject = await makeUser('subject');
    const reviewer = await makeUser('reviewer');
    await verifiedEmailChannel();
    await verifiedDestination(subject, 'email');
    await verifiedDestination(reviewer, 'email');

    const alert = await raise({ level: 'high', subjectUserId: subject });
    const outcome = await deliverAlert(db, { alertId: alert.id, now: at() });

    expect(outcome).toMatchObject({ status: 'delivered', outbound: 1 });

    const rows = await db.select().from(securityDeliveries);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.recipientUserId).toBe(reviewer);
  });

  it('plans nothing twice when delivery is attempted again', async () => {
    const reviewer = await makeUser('reviewer');
    await verifiedEmailChannel();
    await verifiedDestination(reviewer, 'email');

    const alert = await raise({ level: 'high' });
    await deliverAlert(db, { alertId: alert.id, now: at() });
    await deliverAlert(db, { alertId: alert.id, now: at() });

    expect(await db.select().from(securityDeliveries)).toHaveLength(1);
  });

  it('bounds recipients per channel', async () => {
    await verifiedEmailChannel();
    for (let index = 0; index < 14; index += 1) {
      const reviewer = await makeUser(`reviewer${index}`);
      await verifiedDestination(reviewer, 'email');
    }

    const recipients = await resolveChannelRecipients(db, { channel: 'email' });
    expect(recipients.length).toBe(10);
  });
});

describe('sending', () => {
  it('marks an accepted message accepted, and says only that', async () => {
    const reviewer = await makeUser('reviewer');
    await verifiedEmailChannel();
    await verifiedDestination(reviewer, 'email');

    const alert = await raise({ level: 'high' });
    await deliverAlert(db, { alertId: alert.id, now: at() });

    const report = await sendDueDeliveries(db, { now: at() });
    expect(report.accepted).toBe(1);

    const [row] = await db.select().from(securityDeliveries);
    expect(row?.state).toBe('accepted');
    expect(row?.provider).toBe('stub');
    expect(row?.providerMessageId).toMatch(/^stub-email-/);
    expect(row?.acceptedAt).not.toBeNull();
    // Acceptance is not delivery: only a verified receipt may set this.
    expect(row?.deliveredAt).toBeNull();

    const [channel] = await db
      .select()
      .from(securityChannels)
      .where(eq(securityChannels.channel, 'email'));
    expect(channel?.lastDeliveryError).toBeNull();
    expect(channel?.lastVerifiedAt).not.toBeNull();
  });

  it('does not send the same row twice', async () => {
    const reviewer = await makeUser('reviewer');
    await verifiedEmailChannel();
    await verifiedDestination(reviewer, 'email');

    const alert = await raise({ level: 'high' });
    await deliverAlert(db, { alertId: alert.id, now: at() });

    await sendDueDeliveries(db, { now: at() });
    const second = await sendDueDeliveries(db, { now: at() });
    expect(second.examined).toBe(0);

    const [row] = await db.select().from(securityDeliveries);
    expect(row?.attempts).toBe(1);
  });

  it('skips a message whose channel lost its verification before sending', async () => {
    const reviewer = await makeUser('reviewer');
    await verifiedEmailChannel();
    await verifiedDestination(reviewer, 'email');

    const alert = await raise({ level: 'high' });
    await deliverAlert(db, { alertId: alert.id, now: at() });

    await db
      .update(securityChannels)
      .set({ lastVerifiedAt: null })
      .where(eq(securityChannels.channel, 'email'));

    const report = await sendDueDeliveries(db, { now: at() });
    expect(report.unavailable).toBe(1);
    expect(report.accepted).toBe(0);

    const [row] = await db.select().from(securityDeliveries);
    expect(row?.state).toBe('skipped');
    expect(row?.outcomeNote).toContain('no test delivery has been accepted');
  });

  it('leaves a message alone until its retry is due', async () => {
    const reviewer = await makeUser('reviewer');
    await verifiedEmailChannel();
    await verifiedDestination(reviewer, 'email');

    const alert = await raise({ level: 'high' });
    await deliverAlert(db, { alertId: alert.id, now: at() });

    const now = at();
    // Simulate a retryable failure that happened a moment ago.
    await db
      .update(securityDeliveries)
      .set({
        state: 'failed',
        attempts: 1,
        nextAttemptAt: new Date(now.getTime() + 60 * 60 * 1000),
        lastError: 'Simulated provider outage.',
      })
      .where(eq(securityDeliveries.alertId, alert.id));

    const report = await sendDueDeliveries(db, { now });
    expect(report.examined).toBe(0);
  });

  it('recovers a claim left behind by an interrupted worker', async () => {
    const reviewer = await makeUser('reviewer');
    await verifiedEmailChannel();
    await verifiedDestination(reviewer, 'email');

    const alert = await raise({ level: 'high' });
    await deliverAlert(db, { alertId: alert.id, now: at() });

    await db
      .update(securityDeliveries)
      .set({
        state: 'claimed',
        attempts: 1,
        updatedAt: new Date(at().getTime() - 30 * 60 * 1000),
      })
      .where(eq(securityDeliveries.alertId, alert.id));

    const recovered = await recoverStaleClaims(db, { now: at() });
    expect(recovered).toEqual({ requeued: 1, dead: 0 });

    const [row] = await db.select().from(securityDeliveries);
    expect(row?.state).toBe('queued');
    expect(row?.lastError).toContain('stopped before the provider answered');
  });

  it('cancels pending messages when the alert is acknowledged', async () => {
    const reviewer = await makeUser('reviewer');
    await verifiedEmailChannel();
    await verifiedDestination(reviewer, 'email');

    const alert = await raise({ level: 'high' });
    await deliverAlert(db, { alertId: alert.id, now: at() });

    const result = await acknowledgeAlert(db, {
      actor: adminActor(reviewer),
      alertId: alert.id,
      note: 'Reviewer is looking at this now.',
    });
    expect(result.ok).toBe(true);

    const [row] = await db.select().from(securityDeliveries);
    expect(row?.state).toBe('cancelled');
    expect(row?.outcomeNote).toContain('acknowledged');

    const report = await sendDueDeliveries(db, { now: at() });
    expect(report.examined).toBe(0);
  });

  it('cancels directly, and refuses to send afterwards', async () => {
    const reviewer = await makeUser('reviewer');
    await verifiedEmailChannel();
    await verifiedDestination(reviewer, 'email');

    const alert = await raise({ level: 'high' });
    await deliverAlert(db, { alertId: alert.id, now: at() });

    const cancelled = await cancelPendingDeliveries(db, {
      alertId: alert.id,
      reason: 'The alert was resolved before this message was sent.',
    });
    expect(cancelled).toBe(1);

    const report = await sendDueDeliveries(db, { now: at() });
    expect(report.examined).toBe(0);
  });
});

describe('receipts', () => {
  it('moves a delivery to delivered only when a verified receipt arrives', async () => {
    const reviewer = await makeUser('reviewer');
    await verifiedEmailChannel();
    await verifiedDestination(reviewer, 'email');

    const alert = await raise({ level: 'high' });
    await deliverAlert(db, { alertId: alert.id, now: at() });
    await sendDueDeliveries(db, { now: at() });

    const [sent] = await db.select().from(securityDeliveries);
    expect(sent?.state).toBe('accepted');

    const outcome = await applyReceipt(db, {
      receipt: {
        channel: 'email',
        provider: 'stub',
        providerEventId: 'evt-delivered-1',
        outcome: 'delivered',
        rawStatus: 'email.delivered',
        providerMessageId: sent!.providerMessageId,
      },
      rawBody: '{"type":"email.delivered"}',
    });

    expect(outcome).toBe('applied');

    const [row] = await db.select().from(securityDeliveries);
    expect(row?.state).toBe('delivered');
    expect(row?.deliveredAt).not.toBeNull();
  });

  it('ignores a replayed receipt', async () => {
    const reviewer = await makeUser('reviewer');
    await verifiedEmailChannel();
    await verifiedDestination(reviewer, 'email');

    const alert = await raise({ level: 'high' });
    await deliverAlert(db, { alertId: alert.id, now: at() });
    await sendDueDeliveries(db, { now: at() });
    const [sent] = await db.select().from(securityDeliveries);

    const receipt = {
      channel: 'email' as const,
      provider: 'stub',
      providerEventId: 'evt-duplicate',
      outcome: 'delivered' as const,
      rawStatus: 'email.delivered',
      providerMessageId: sent!.providerMessageId,
    };

    expect(await applyReceipt(db, { receipt, rawBody: '{}' })).toBe('applied');
    expect(await applyReceipt(db, { receipt, rawBody: '{}' })).toBe('duplicate');
    expect(await db.select().from(securityDeliveryReceipts)).toHaveLength(1);
  });

  it('keeps a receipt that matches no delivery rather than dropping it', async () => {
    const outcome = await applyReceipt(db, {
      receipt: {
        channel: 'email',
        provider: 'stub',
        providerEventId: 'evt-orphan',
        outcome: 'delivered',
        rawStatus: 'email.delivered',
        providerMessageId: 'never-sent-by-us',
      },
      rawBody: '{}',
    });

    expect(outcome).toBe('unmatched');
    expect(await db.select().from(securityDeliveryReceipts)).toHaveLength(1);
  });
});

describe('destinations', () => {
  it('stores a hashed code and never the code itself', async () => {
    const reviewer = await makeUser('reviewer');
    const env = { SECURITY_NOTIFY_CODE_SECRET: 'pepper' };
    const saved = await setDestination(db, {
      userId: reviewer,
      channel: 'email',
      destination: 'Reviewer@Test.dev',
      env,
    });

    expect(saved.ok).toBe(true);
    if (!saved.ok) return;

    const [row] = await db.select().from(securityDestinations);
    expect(row?.destination).toBe('reviewer@test.dev');
    expect(row?.codeHash).not.toBeNull();
    expect(row?.codeHash).not.toContain(saved.code);
    expect(row?.verifiedAt).toBeNull();
    expect(row?.codeHash).toBe(
      hashCode('email', 'reviewer@test.dev', saved.code, {
        SECURITY_NOTIFY_CODE_SECRET: 'pepper',
      }),
    );
    expect(maskDestination('email', row!.destination)).not.toContain('reviewer@');
  });

  it('verifies with the right code and burns an attempt on a wrong one', async () => {
    const reviewer = await makeUser('reviewer');
    const env = { SECURITY_NOTIFY_CODE_SECRET: 'pepper' };
    const saved = await setDestination(db, {
      userId: reviewer,
      channel: 'sms',
      destination: '+2348012345678',
      env,
    });
    if (!saved.ok) throw new Error('destination not saved');

    const wrong = await confirmDestination(db, {
      userId: reviewer,
      channel: 'sms',
      code: saved.code === '000000' ? '111111' : '000000',
      env,
    });
    expect(wrong.ok).toBe(false);

    const [afterWrong] = await db.select().from(securityDestinations);
    expect(afterWrong?.codeAttempts).toBe(1);
    expect(afterWrong?.verifiedAt).toBeNull();

    const right = await confirmDestination(db, {
      userId: reviewer,
      channel: 'sms',
      code: saved.code,
      env,
    });
    expect(right.ok).toBe(true);

    const [verified] = await db.select().from(securityDestinations);
    expect(verified?.verifiedAt).not.toBeNull();
    expect(verified?.codeHash).toBeNull();
  });

  it('refuses an expired code', async () => {
    const reviewer = await makeUser('reviewer');
    const env = { SECURITY_NOTIFY_CODE_SECRET: 'pepper' };
    const saved = await setDestination(db, {
      userId: reviewer,
      channel: 'email',
      destination: 'reviewer@test.dev',
      env,
      now: new Date('2026-03-01T09:00:00Z'),
    });
    if (!saved.ok) throw new Error('destination not saved');

    const late = await confirmDestination(db, {
      userId: reviewer,
      channel: 'email',
      code: saved.code,
      env,
      now: new Date('2026-03-01T10:00:00Z'),
    });
    expect(late.ok).toBe(false);
    if (!late.ok) expect(late.reason).toContain('expired');
  });
});

describe('on-call', () => {
  it('accepts a reviewer with a confirmed destination and orders the roster', async () => {
    const first = await makeUser('first');
    const second = await makeUser('second');
    await verifiedEmailChannel();
    await verifiedDestination(first, 'email');
    await verifiedDestination(second, 'email');

    expect(
      (
        await setOnCallEntry(db, {
          actorUserId: first,
          userId: second,
          channel: 'email',
          position: 2,
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await setOnCallEntry(db, {
          actorUserId: first,
          userId: first,
          channel: 'email',
          position: 1,
        })
      ).ok,
    ).toBe(true);

    const roster = await listOnCallRoster(db);
    expect(roster.map((entry) => entry.userId)).toEqual([first, second]);
    expect(roster.every((entry) => entry.destinationVerified)).toBe(true);
  });

  it('refuses a reviewer with no confirmed destination', async () => {
    const reviewer = await makeUser('reviewer');
    await verifiedEmailChannel();

    const result = await setOnCallEntry(db, {
      actorUserId: reviewer,
      userId: reviewer,
      channel: 'email',
      position: 1,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('no confirmed destination');
  });

  it('refuses an ordinary member, who could not read alerts anyway', async () => {
    const member = await makeUser('member', 'member');
    await verifiedDestination(member, 'email');

    const result = await setOnCallEntry(db, {
      actorUserId: member,
      userId: member,
      channel: 'email',
      position: 1,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('platform owners and administrators');
  });

  it('sends an escalation to the roster, not to every reviewer', async () => {
    const onCall = await makeUser('oncall');
    const other = await makeUser('other');
    await verifiedEmailChannel();
    await verifiedDestination(onCall, 'email');
    await verifiedDestination(other, 'email');
    await setOnCallEntry(db, {
      actorUserId: onCall,
      userId: onCall,
      channel: 'email',
      position: 1,
    });

    const alert = await raise({ level: 'high' });
    await deliverAlert(db, { alertId: alert.id, now: at() });

    const escalated = await escalateAlert(db, {
      actor: adminActor(onCall),
      alertId: alert.id,
      note: 'Nobody has acknowledged this within the window.',
    });
    expect(escalated.ok).toBe(true);

    const rows = await db.select().from(securityDeliveries);
    const generationTwo = rows.filter((row) => row.generation === 2);
    expect(generationTwo).toHaveLength(1);
    expect(generationTwo[0]?.recipientUserId).toBe(onCall);
  });

  it('lists open high alerts as unresolved escalations', async () => {
    const reviewer = await makeUser('reviewer');
    await verifiedEmailChannel();
    await verifiedDestination(reviewer, 'email');

    const alert = await raise({ level: 'critical' });
    await deliverAlert(db, { alertId: alert.id, now: at() });

    const escalations = await listCurrentEscalations(db);
    expect(escalations.map((entry) => entry.reference)).toContain(alert.reference);
  });
});

describe('channel configuration', () => {
  it('records the change with a reason and clears verification when the provider changes', async () => {
    const reviewer = await makeUser('reviewer');
    await verifiedEmailChannel();

    const result = await configureChannel(db, {
      actor: adminActor(reviewer),
      channel: 'email',
      enabled: true,
      provider: 'resend',
      senderIdentity: 'security@caravan.test',
      reason: 'Moving to the production email provider.',
      env: ENV,
    });

    expect(result.ok).toBe(true);

    const [channel] = await db
      .select()
      .from(securityChannels)
      .where(eq(securityChannels.channel, 'email'));
    expect(channel?.provider).toBe('resend');
    // A different provider has not been proven: the old test says nothing.
    expect(channel?.lastVerifiedAt).toBeNull();

    const [audit] = await db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, 'security.channel.updated'));
    expect(audit?.metadata).toMatchObject({ channel: 'email', verificationCleared: true });
  });

  it('refuses a provider that is not implemented for the channel', async () => {
    const reviewer = await makeUser('reviewer');
    const result = await configureChannel(db, {
      actor: adminActor(reviewer),
      channel: 'email',
      enabled: true,
      provider: 'sendgrid',
      reason: 'Trying a provider this build does not implement.',
      env: ENV,
    });

    expect(result.ok).toBe(false);
  });

  it('refuses to configure Web Push', async () => {
    const reviewer = await makeUser('reviewer');
    const result = await configureChannel(db, {
      actor: adminActor(reviewer),
      channel: 'push',
      enabled: true,
      reason: 'Attempting to switch on an unimplemented channel.',
      env: ENV,
    });

    expect(result.ok).toBe(false);
  });
});

describe('test deliveries', () => {
  it('verifies a channel only after the provider accepts the test', async () => {
    const reviewer = await makeUser('reviewer');
    await db.insert(securityChannels).values({
      channel: 'email',
      enabled: true,
      provider: 'stub',
      reason: 'Switched on, waiting for a test.',
    });
    await verifiedDestination(reviewer, 'email');

    const result = await sendTestDelivery(db, { channel: 'email', userId: reviewer, env: ENV });
    expect(result.ok).toBe(true);

    const [channel] = await db
      .select()
      .from(securityChannels)
      .where(eq(securityChannels.channel, 'email'));
    expect(channel?.lastVerifiedAt).not.toBeNull();

    const [row] = await db
      .select()
      .from(securityDeliveries)
      .where(eq(securityDeliveries.testDestination, true));
    expect(row?.state).toBe('accepted');
    expect(row?.alertId).toBeNull();
  });

  it('refuses a test to an unconfirmed destination', async () => {
    const reviewer = await makeUser('reviewer');
    await db.insert(securityChannels).values({
      channel: 'email',
      enabled: true,
      provider: 'stub',
      reason: 'Switched on, waiting for a test.',
    });

    const result = await sendTestDelivery(db, { channel: 'email', userId: reviewer, env: ENV });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('confirm your own destination');
  });

  it('refuses a test when the provider is not configured', async () => {
    const reviewer = await makeUser('reviewer');
    const result = await sendTestDelivery(db, {
      channel: 'sms',
      userId: reviewer,
      env: { NODE_ENV: 'test' },
    });
    expect(result.ok).toBe(false);
  });

  it('refuses to test in-app, which needs no provider', async () => {
    const reviewer = await makeUser('reviewer');
    const result = await sendTestDelivery(db, { channel: 'in_app', userId: reviewer, env: ENV });
    expect(result.ok).toBe(false);
  });
});

describe('quiet hours', () => {
  it('defers a high-priority email but never the in-app record', async () => {
    const reviewer = await makeUser('reviewer');
    await verifiedEmailChannel();
    await verifiedDestination(reviewer, 'email');

    // 23:30 in Lagos: inside the quiet window.
    const quietNow = new Date('2026-03-10T22:30:00Z');
    const alert = await raise({ level: 'high', now: quietNow });
    await deliverAlert(db, { alertId: alert.id, now: quietNow });

    const [row] = await db
      .select()
      .from(securityDeliveries)
      .where(
        and(eq(securityDeliveries.alertId, alert.id), eq(securityDeliveries.channel, 'email')),
      );

    expect(row?.state).toBe('queued');
    expect(row?.nextAttemptAt).not.toBeNull();
    expect(row!.nextAttemptAt!.getTime()).toBeGreaterThan(quietNow.getTime());

    // The in-app notification was still written at the time it happened.
    const inApp = await db.select().from(notifications).where(eq(notifications.entityId, alert.id));
    expect(inApp.length).toBeGreaterThan(0);
  });

  it('sends the deferred message when the quiet window closes', async () => {
    const reviewer = await makeUser('reviewer');
    await verifiedEmailChannel();
    await verifiedDestination(reviewer, 'email');

    const quietNow = new Date('2026-03-10T22:30:00Z');
    const alert = await raise({ level: 'high', now: quietNow });
    await deliverAlert(db, { alertId: alert.id, now: quietNow });

    // Deferred, not dropped: nothing is due while the window is open.
    const during = await sendDueDeliveries(db, { now: quietNow });
    expect(during.examined).toBe(0);

    const [deferred] = await db.select().from(securityDeliveries);
    expect(deferred?.state).toBe('queued');
    expect(deferred?.attempts).toBe(0);

    // The moment it comes due, it is sent — the retry budget was untouched.
    const morning = await sendDueDeliveries(db, { now: deferred!.nextAttemptAt! });
    expect(morning.accepted).toBe(1);

    const [sent] = await db.select().from(securityDeliveries);
    expect(sent?.state).toBe('accepted');
    expect(sent?.attempts).toBe(1);
  });

  it('never defers an urgent alert', async () => {
    const reviewer = await makeUser('reviewer');
    await verifiedEmailChannel();
    await verifiedDestination(reviewer, 'email');

    const quietNow = new Date('2026-03-10T22:30:00Z');
    const alert = await raise({ level: 'critical', now: quietNow });
    await deliverAlert(db, { alertId: alert.id, now: quietNow });

    const [row] = await db.select().from(securityDeliveries);
    expect(row?.nextAttemptAt).toBeNull();

    const report = await sendDueDeliveries(db, { now: quietNow });
    expect(report.accepted).toBe(1);
  });
});
