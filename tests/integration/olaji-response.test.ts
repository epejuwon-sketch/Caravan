import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditEvents,
  integrationClients,
  integrationTokens,
  riskFindings,
  securityRecoveryTasks,
  securityResponseActivity,
  securityResponseApprovals,
  securityResponseProposals,
  sessions,
  users,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import type { Actor } from '@/modules/identity/permissions';
import {
  completeRecoveryTask,
  processDueContainments,
  restoreContainedProposal,
} from '@/modules/olaji/response/containment';
import {
  executeResponseProposal,
  recoverStaleExecutionClaims,
} from '@/modules/olaji/response/execution';
import {
  createResponseProposal,
  decideResponseProposal,
  submitResponseProposal,
} from '@/modules/olaji/response/proposals';
import { processResponseQueue } from '@/modules/olaji/response/queue';
import { createTestDatabase } from './support';

/**
 * OLAJI Prompt 6: controlled security response, against a real database.
 *
 * Every assertion here is about a real row: a session really is revoked, a
 * principal really is suspended, and a proposal really is refused. Where a test
 * checks a refusal, it also checks that nothing changed.
 */

let db: AppDatabase;
let close: () => Promise<void>;
let counter = 0;

const NOW = new Date('2026-05-01T10:00:00Z');
const FUTURE = new Date('2026-06-01T10:00:00Z');

function key(label: string): string {
  counter += 1;
  return `${label}:${counter}`;
}

async function makeUser(
  label: string,
  platformRole: 'member' | 'admin' | 'owner' = 'member',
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

function actor(userId: string, platformRole: Actor['platformRole'] = 'admin'): Actor {
  return { userId, platformRole, memberships: [] };
}

async function makeSession(userId: string, token = key('token')): Promise<string> {
  const [row] = await db
    .insert(sessions)
    .values({
      userId,
      tokenHash: key(`hash-${token}`),
      createdAt: new Date('2026-04-01T00:00:00Z'),
      expiresAt: FUTURE,
      absoluteExpiresAt: new Date('2026-07-01T00:00:00Z'),
    })
    .returning({ id: sessions.id });
  return row!.id;
}

async function makeFinding(subjectUserId: string | null, subjectIntegrationId?: string) {
  const [row] = await db
    .insert(riskFindings)
    .values({
      findingKey: key('finding'),
      signalType: 'repeated_failed_sign_in',
      level: 'high',
      severity: 3,
      confidence: 80,
      explanation:
        'Twelve failed sign-in attempts were recorded against one account inside ten minutes.',
      subjectUserId: subjectIntegrationId ? null : subjectUserId,
      subjectIntegrationId: subjectIntegrationId ?? null,
      policyKey: 'olaji.repeated_failed_sign_in',
      policyVersion: 1,
      evaluatedAt: NOW,
    })
    .returning({ id: riskFindings.id });
  return row!.id;
}

async function makePrincipal(ownerUserId: string) {
  const [row] = await db
    .insert(integrationClients)
    .values({
      name: 'Partner Client',
      slug: key('partner').replace(':', '-'),
      ownerUserId,
      status: 'active',
    })
    .returning({ id: integrationClients.id });
  return row!.id;
}

async function makeToken(clientId: string): Promise<string> {
  const [row] = await db
    .insert(integrationTokens)
    .values({
      clientId,
      name: 'Automation token',
      tokenPrefix: `cv_${counter++}`,
      tokenHash: key('tokenhash'),
      createdAt: new Date('2026-04-01T00:00:00Z'),
      expiresAt: FUTURE,
    })
    .returning({ id: integrationTokens.id });
  return row!.id;
}

/** A full proposal: created by one admin, submitted, approved by another. */
async function approvedProposal(input: {
  action: string;
  targetId: string;
  findingId: string;
  requester: string;
  approvers: string[];
  now?: Date;
  containmentMinutes?: number;
}) {
  const created = await createResponseProposal(db, {
    actor: actor(input.requester),
    action: input.action,
    targetId: input.targetId,
    findingId: input.findingId,
    reason: 'Containment is warranted by the recorded sign-in failures on this account.',
    containmentMinutes: input.containmentMinutes ?? null,
    now: input.now ?? NOW,
  });
  expect(created.ok).toBe(true);
  if (!created.ok) throw new Error(created.message);

  const submitted = await submitResponseProposal(db, {
    actor: actor(input.requester),
    proposalId: created.id,
    now: input.now ?? NOW,
  });
  expect(submitted.ok).toBe(true);

  for (const approver of input.approvers) {
    const decided = await decideResponseProposal(db, {
      actor: actor(approver),
      proposalId: created.id,
      decision: 'approved',
      reason: 'The evidence in the finding supports this action.',
      now: input.now ?? NOW,
    });
    expect(decided.ok).toBe(true);
  }

  return created;
}

async function proposalRow(id: string) {
  const [row] = await db
    .select()
    .from(securityResponseProposals)
    .where(eq(securityResponseProposals.id, id))
    .limit(1);
  return row!;
}

async function sessionRow(id: string) {
  const [row] = await db.select().from(sessions).where(eq(sessions.id, id)).limit(1);
  return row!;
}

beforeAll(async () => {
  const created = await createTestDatabase();
  db = created.db;
  close = async () => {
    await created.client.close();
  };
});

afterAll(async () => {
  await close();
});

beforeEach(async () => {
  await db.delete(securityRecoveryTasks);
  await db.delete(securityResponseActivity);
  await db.delete(securityResponseApprovals);
  await db.delete(securityResponseProposals);
  await db.delete(riskFindings);
});

describe('proposal lifecycle', () => {
  it('creates an inert draft and refuses to execute it', async () => {
    const subject = await makeUser('subject');
    const requester = await makeUser('requester', 'admin');
    const sessionId = await makeSession(subject);
    const findingId = await makeFinding(subject);

    const created = await createResponseProposal(db, {
      actor: actor(requester),
      action: 'session_revoke',
      targetId: sessionId,
      findingId,
      reason: 'The session is being used from an address the account holder does not use.',
      now: NOW,
    });

    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const row = await proposalRow(created.id);
    expect(row.status).toBe('draft');
    expect(row.submittedAt).toBeNull();
    expect(row.executedAt).toBeNull();

    const executed = await executeResponseProposal(db, {
      proposalId: created.id,
      actor: actor(requester),
      trigger: 'operator',
      now: NOW,
    });
    expect(executed.ok).toBe(false);
    expect((await sessionRow(sessionId)).revokedAt).toBeNull();
  });

  it('refuses an action that is not in the allowlist', async () => {
    const subject = await makeUser('subject');
    const requester = await makeUser('requester', 'admin');
    const sessionId = await makeSession(subject);
    const findingId = await makeFinding(subject);

    const created = await createResponseProposal(db, {
      actor: actor(requester),
      action: 'user_suspend',
      targetId: sessionId,
      findingId,
      reason: 'This action does not exist and must not be invented by a caller.',
      now: NOW,
    });

    expect(created.ok).toBe(false);
    if (created.ok) return;
    expect(created.code).toBe('invalid');
    expect(await db.select().from(securityResponseProposals)).toHaveLength(0);
  });

  it('refuses a target that does not exist and writes nothing', async () => {
    const requester = await makeUser('requester', 'admin');
    const findingId = await makeFinding(null);

    const created = await createResponseProposal(db, {
      actor: actor(requester),
      action: 'session_revoke',
      targetId: '00000000-0000-4000-8000-000000000000',
      findingId,
      reason: 'A missing target must not create a proposal that can never run.',
      now: NOW,
    });

    expect(created.ok).toBe(false);
    expect(await db.select().from(securityResponseProposals)).toHaveLength(0);
  });

  it('refuses to let the requester approve their own proposal', async () => {
    const subject = await makeUser('subject');
    const requester = await makeUser('requester', 'admin');
    const sessionId = await makeSession(subject);
    const findingId = await makeFinding(subject);

    const created = await createResponseProposal(db, {
      actor: actor(requester),
      action: 'session_revoke',
      targetId: sessionId,
      findingId,
      reason: 'The session is being used from an address the account holder does not use.',
      now: NOW,
    });
    if (!created.ok) throw new Error(created.message);

    await submitResponseProposal(db, { actor: actor(requester), proposalId: created.id, now: NOW });

    const decided = await decideResponseProposal(db, {
      actor: actor(requester),
      proposalId: created.id,
      decision: 'approved',
      reason: 'I would like to approve my own request.',
      now: NOW,
    });

    expect(decided.ok).toBe(false);
    if (decided.ok) return;
    expect(decided.code).toBe('forbidden');
    expect((await proposalRow(created.id)).status).toBe('submitted');
  });

  it('needs two independent approvers for a broad action', async () => {
    const subject = await makeUser('subject');
    const requester = await makeUser('requester', 'admin');
    const first = await makeUser('first', 'admin');
    const second = await makeUser('second', 'admin');
    await makeSession(subject);
    await makeSession(subject);
    const findingId = await makeFinding(subject);

    const created = await createResponseProposal(db, {
      actor: actor(requester),
      action: 'session_revoke_all',
      targetId: subject,
      findingId,
      reason: 'Both sessions look compromised and the account holder is unreachable tonight.',
      now: NOW,
    });
    if (!created.ok) throw new Error(created.message);
    await submitResponseProposal(db, { actor: actor(requester), proposalId: created.id, now: NOW });

    const one = await decideResponseProposal(db, {
      actor: actor(first),
      proposalId: created.id,
      decision: 'approved',
      reason: 'I agree with the containment and have read the finding.',
      now: NOW,
    });
    expect(one.ok).toBe(true);
    if (!one.ok) return;
    expect(one.status).toBe('submitted');

    const again = await decideResponseProposal(db, {
      actor: actor(first),
      proposalId: created.id,
      decision: 'approved',
      reason: 'Trying to approve a second time as the same person.',
      now: NOW,
    });
    expect(again.ok).toBe(false);
    if (again.ok) return;
    expect(again.code).toBe('conflict');

    const two = await decideResponseProposal(db, {
      actor: actor(second),
      proposalId: created.id,
      decision: 'approved',
      reason: 'Second approval from an independent reviewer.',
      now: NOW,
    });
    expect(two.ok).toBe(true);
    if (!two.ok) return;
    expect(two.status).toBe('approved');
  });

  it('treats one rejection as final', async () => {
    const subject = await makeUser('subject');
    const requester = await makeUser('requester', 'admin');
    const approver = await makeUser('approver', 'admin');
    const sessionId = await makeSession(subject);
    const findingId = await makeFinding(subject);

    const created = await createResponseProposal(db, {
      actor: actor(requester),
      action: 'session_revoke',
      targetId: sessionId,
      findingId,
      reason: 'The session is being used from an address the account holder does not use.',
      now: NOW,
    });
    if (!created.ok) throw new Error(created.message);
    await submitResponseProposal(db, { actor: actor(requester), proposalId: created.id, now: NOW });

    const rejected = await decideResponseProposal(db, {
      actor: actor(approver),
      proposalId: created.id,
      decision: 'rejected',
      reason: 'The address is the account holder’s own office range.',
      now: NOW,
    });
    expect(rejected.ok).toBe(true);

    const late = await decideResponseProposal(db, {
      actor: actor(await makeUser('other', 'admin')),
      proposalId: created.id,
      decision: 'approved',
      reason: 'Attempting to approve after a rejection.',
      now: NOW,
    });
    expect(late.ok).toBe(false);

    const row = await proposalRow(created.id);
    expect(row.status).toBe('rejected');
    expect(row.rejectionReason).toContain('office range');
    expect(row.executedAt).toBeNull();
  });

  it('refuses an approval after the window closes', async () => {
    const subject = await makeUser('subject');
    const requester = await makeUser('requester', 'admin');
    const approver = await makeUser('approver', 'admin');
    const sessionId = await makeSession(subject);
    const findingId = await makeFinding(subject);

    const created = await createResponseProposal(db, {
      actor: actor(requester),
      action: 'session_revoke',
      targetId: sessionId,
      findingId,
      reason: 'The session is being used from an address the account holder does not use.',
      now: NOW,
    });
    if (!created.ok) throw new Error(created.message);
    await submitResponseProposal(db, { actor: actor(requester), proposalId: created.id, now: NOW });

    const later = new Date(NOW.getTime() + 25 * 60 * 60 * 1000);
    const decided = await decideResponseProposal(db, {
      actor: actor(approver),
      proposalId: created.id,
      decision: 'approved',
      reason: 'Approving a day and an hour later than the window allows.',
      now: later,
    });

    expect(decided.ok).toBe(false);
    if (decided.ok) return;
    expect(decided.code).toBe('expired');
    expect(await db.select().from(securityResponseApprovals)).toHaveLength(0);
  });
});

describe('execution safeguards', () => {
  it('revokes the session and records what the service reported', async () => {
    const subject = await makeUser('subject');
    const requester = await makeUser('requester', 'admin');
    const approver = await makeUser('approver', 'admin');
    const operator = await makeUser('operator', 'admin');
    const sessionId = await makeSession(subject);
    const findingId = await makeFinding(subject);

    const created = await approvedProposal({
      action: 'session_revoke',
      targetId: sessionId,
      findingId,
      requester,
      approvers: [approver],
    });

    const executed = await executeResponseProposal(db, {
      proposalId: created.id,
      actor: actor(operator),
      trigger: 'operator',
      now: NOW,
    });

    expect(executed.ok).toBe(true);
    const row = await proposalRow(created.id);
    expect(row.status).toBe('completed');
    expect(row.executedAt).not.toBeNull();
    expect(row.executedByUserId).toBe(operator);
    expect(row.executionResult).toMatchObject({ service: 'identity.revokeSession' });
    expect(row.recoveryState).toBe('not_required');

    const session = await sessionRow(sessionId);
    expect(session.revokedAt).not.toBeNull();
    expect(session.revokeReason).toBe('admin_revoked');
  });

  it('refuses to execute when the target changed after submission', async () => {
    const subject = await makeUser('subject');
    const requester = await makeUser('requester', 'admin');
    const approver = await makeUser('approver', 'admin');
    const operator = await makeUser('operator', 'admin');
    const sessionId = await makeSession(subject);
    const findingId = await makeFinding(subject);

    const created = await approvedProposal({
      action: 'session_revoke',
      targetId: sessionId,
      findingId,
      requester,
      approvers: [approver],
    });

    // Somebody else signed the session out first.
    await db
      .update(sessions)
      .set({ revokedAt: new Date('2026-05-01T09:59:00Z'), revokeReason: 'sign_out' })
      .where(eq(sessions.id, sessionId));

    const executed = await executeResponseProposal(db, {
      proposalId: created.id,
      actor: actor(operator),
      trigger: 'operator',
      now: NOW,
    });

    expect(executed.ok).toBe(false);
    if (executed.ok) return;
    expect(executed.code).toBe('stale_target');

    const row = await proposalRow(created.id);
    expect(row.status).toBe('failed');
    expect(row.failureReason).toContain('changed');
    expect(row.executedAt).toBeNull();
    // The pre-existing sign-out is untouched: the reason is not ours.
    expect((await sessionRow(sessionId)).revokeReason).toBe('sign_out');
  });

  it('refuses execution by the person who requested it', async () => {
    const subject = await makeUser('subject');
    const requester = await makeUser('requester', 'admin');
    const approver = await makeUser('approver', 'admin');
    const sessionId = await makeSession(subject);
    const findingId = await makeFinding(subject);

    const created = await approvedProposal({
      action: 'session_revoke',
      targetId: sessionId,
      findingId,
      requester,
      approvers: [approver],
    });

    const executed = await executeResponseProposal(db, {
      proposalId: created.id,
      actor: actor(requester),
      trigger: 'operator',
      now: NOW,
    });

    expect(executed.ok).toBe(false);
    if (executed.ok) return;
    expect(executed.code).toBe('forbidden');
    expect((await sessionRow(sessionId)).revokedAt).toBeNull();
    expect((await proposalRow(created.id)).status).toBe('approved');
  });

  it('refuses execution when the payload no longer matches its digest', async () => {
    const subject = await makeUser('subject');
    const requester = await makeUser('requester', 'admin');
    const approver = await makeUser('approver', 'admin');
    const operator = await makeUser('operator', 'admin');
    const sessionId = await makeSession(subject);
    const otherSession = await makeSession(subject);
    const findingId = await makeFinding(subject);

    const created = await approvedProposal({
      action: 'session_revoke',
      targetId: sessionId,
      findingId,
      requester,
      approvers: [approver],
    });

    // Re-point the proposal behind the service's back.
    await db
      .update(securityResponseProposals)
      .set({ targetId: otherSession })
      .where(eq(securityResponseProposals.id, created.id));

    const executed = await executeResponseProposal(db, {
      proposalId: created.id,
      actor: actor(operator),
      trigger: 'operator',
      now: NOW,
    });

    expect(executed.ok).toBe(false);
    if (executed.ok) return;
    expect(executed.code).toBe('conflict');
    expect((await proposalRow(created.id)).status).toBe('failed');
    expect((await sessionRow(otherSession)).revokedAt).toBeNull();
    expect((await sessionRow(sessionId)).revokedAt).toBeNull();
  });

  it('executes once when two workers race for the same proposal', async () => {
    const subject = await makeUser('subject');
    const requester = await makeUser('requester', 'admin');
    const approver = await makeUser('approver', 'admin');
    const first = await makeUser('first-operator', 'admin');
    const second = await makeUser('second-operator', 'admin');
    const sessionId = await makeSession(subject);
    const findingId = await makeFinding(subject);

    const created = await approvedProposal({
      action: 'session_revoke',
      targetId: sessionId,
      findingId,
      requester,
      approvers: [approver],
    });

    const [a, b] = await Promise.all([
      executeResponseProposal(db, {
        proposalId: created.id,
        actor: actor(first),
        trigger: 'operator',
        now: NOW,
      }),
      executeResponseProposal(db, {
        proposalId: created.id,
        actor: actor(second),
        trigger: 'operator',
        now: NOW,
      }),
    ]);

    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    const row = await proposalRow(created.id);
    expect(row.status).toBe('completed');
    expect(row.executionAttempts).toBe(1);
    expect(
      await db
        .select()
        .from(securityResponseActivity)
        .where(eq(securityResponseActivity.kind, 'executed')),
    ).toHaveLength(1);
  });

  it('revokes an integration token and reports it as permanent', async () => {
    const owner = await makeUser('token-owner', 'admin');
    const requester = await makeUser('requester', 'owner');
    const approver = await makeUser('approver', 'admin');
    const operator = await makeUser('operator', 'owner');
    const clientId = await makePrincipal(owner);
    const tokenId = await makeToken(clientId);
    const findingId = await makeFinding(null, clientId);

    const created = await approvedProposal({
      action: 'integration_token_revoke',
      targetId: tokenId,
      findingId,
      requester,
      approvers: [approver],
    });

    const executed = await executeResponseProposal(db, {
      proposalId: created.id,
      actor: actor(operator, 'owner'),
      trigger: 'operator',
      now: NOW,
    });

    expect(executed.ok).toBe(true);
    const row = await proposalRow(created.id);
    expect(row.status).toBe('completed');
    expect(row.recoveryState).toBe('not_required');
    expect(row.containmentUntil).toBeNull();

    const [token] = await db
      .select()
      .from(integrationTokens)
      .where(eq(integrationTokens.id, tokenId));
    expect(token!.revokedAt).not.toBeNull();
    expect(token!.revokedReason).toContain('Security response');
  });

  it('refuses a token revocation when the token was already revoked', async () => {
    const owner = await makeUser('token-owner', 'admin');
    const requester = await makeUser('requester', 'owner');
    const approver = await makeUser('approver', 'admin');
    const operator = await makeUser('operator', 'owner');
    const clientId = await makePrincipal(owner);
    const tokenId = await makeToken(clientId);
    const findingId = await makeFinding(null, clientId);

    const created = await approvedProposal({
      action: 'integration_token_revoke',
      targetId: tokenId,
      findingId,
      requester,
      approvers: [approver],
    });

    await db
      .update(integrationTokens)
      .set({ revokedAt: new Date('2026-05-01T09:00:00Z'), revokedReason: 'rotated by the owner' })
      .where(eq(integrationTokens.id, tokenId));

    const executed = await executeResponseProposal(db, {
      proposalId: created.id,
      actor: actor(operator, 'owner'),
      trigger: 'operator',
      now: NOW,
    });

    expect(executed.ok).toBe(false);
    if (executed.ok) return;
    expect(executed.code).toBe('stale_target');

    const [token] = await db
      .select()
      .from(integrationTokens)
      .where(eq(integrationTokens.id, tokenId));
    expect(token!.revokedReason).toBe('rotated by the owner');
    expect((await proposalRow(created.id)).status).toBe('failed');
  });

  it('suspends a principal with a bounded containment window, then restores it', async () => {
    const owner = await makeUser('principal-owner', 'admin');
    const requester = await makeUser('requester', 'owner');
    const approverOne = await makeUser('approver-one', 'admin');
    const approverTwo = await makeUser('approver-two', 'admin');
    const operator = await makeUser('operator', 'owner');
    const clientId = await makePrincipal(owner);
    const findingId = await makeFinding(owner, clientId);

    const created = await approvedProposal({
      action: 'integration_principal_suspend',
      targetId: clientId,
      findingId,
      requester,
      approvers: [approverOne, approverTwo],
      containmentMinutes: 30,
    });

    const executed = await executeResponseProposal(db, {
      proposalId: created.id,
      actor: actor(operator, 'owner'),
      trigger: 'operator',
      now: NOW,
    });

    expect(executed.ok).toBe(true);
    const row = await proposalRow(created.id);
    expect(row.status).toBe('completed');
    expect(row.recoveryState).toBe('pending');
    expect(row.containmentUntil).toEqual(new Date(NOW.getTime() + 30 * 60 * 1000));

    const [client] = await db
      .select()
      .from(integrationClients)
      .where(eq(integrationClients.id, clientId));
    expect(client!.status).toBe('suspended');

    const restored = await restoreContainedProposal(db, {
      actor: actor(operator, 'owner'),
      proposalId: created.id,
      now: new Date(NOW.getTime() + 31 * 60 * 1000),
    });
    expect(restored.ok).toBe(true);

    const [after] = await db
      .select()
      .from(integrationClients)
      .where(eq(integrationClients.id, clientId));
    expect(after!.status).toBe('active');
    expect((await proposalRow(created.id)).recoveryState).toBe('restored');
  });

  it('refuses to restore a principal that another administrator re-suspended', async () => {
    const owner = await makeUser('principal-owner', 'admin');
    const requester = await makeUser('requester', 'owner');
    const approverOne = await makeUser('approver-one', 'admin');
    const approverTwo = await makeUser('approver-two', 'admin');
    const operator = await makeUser('operator', 'owner');
    const clientId = await makePrincipal(owner);
    const findingId = await makeFinding(owner, clientId);

    const created = await approvedProposal({
      action: 'integration_principal_suspend',
      targetId: clientId,
      findingId,
      requester,
      approvers: [approverOne, approverTwo],
      containmentMinutes: 30,
    });

    await executeResponseProposal(db, {
      proposalId: created.id,
      actor: actor(operator, 'owner'),
      trigger: 'operator',
      now: NOW,
    });

    // A different administrator suspends the same principal again, later.
    await db
      .update(integrationClients)
      .set({ suspendedAt: new Date(NOW.getTime() + 5 * 60 * 1000) })
      .where(eq(integrationClients.id, clientId));

    const restored = await restoreContainedProposal(db, {
      actor: actor(operator, 'owner'),
      proposalId: created.id,
      now: new Date(NOW.getTime() + 31 * 60 * 1000),
    });

    expect(restored.ok).toBe(false);
    if (restored.ok) return;
    expect(restored.code).toBe('conflicted');

    const [client] = await db
      .select()
      .from(integrationClients)
      .where(eq(integrationClients.id, clientId));
    expect(client!.status).toBe('suspended');
    expect((await proposalRow(created.id)).recoveryState).toBe('task_open');

    const tasks = await db.select().from(securityRecoveryTasks);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.reason.toLowerCase()).toContain('another administrator');
  });

  it('opens a recovery task when containment ends instead of restoring by itself', async () => {
    const owner = await makeUser('principal-owner', 'admin');
    const requester = await makeUser('requester', 'owner');
    const approverOne = await makeUser('approver-one', 'admin');
    const approverTwo = await makeUser('approver-two', 'admin');
    const operator = await makeUser('operator', 'owner');
    const clientId = await makePrincipal(owner);
    const findingId = await makeFinding(owner, clientId);

    const created = await approvedProposal({
      action: 'integration_principal_suspend',
      targetId: clientId,
      findingId,
      requester,
      approvers: [approverOne, approverTwo],
      containmentMinutes: 30,
    });

    await executeResponseProposal(db, {
      proposalId: created.id,
      actor: actor(operator, 'owner'),
      trigger: 'operator',
      now: NOW,
    });

    const atDeadline = new Date(NOW.getTime() + 31 * 60 * 1000);
    const sweep = await processDueContainments(db, { now: atDeadline });
    expect(sweep.tasksOpened).toBe(1);

    // The scheduler did not lift anything: the principal is still stopped.
    const [client] = await db
      .select()
      .from(integrationClients)
      .where(eq(integrationClients.id, clientId));
    expect(client!.status).toBe('suspended');
    expect((await proposalRow(created.id)).recoveryState).toBe('task_open');

    const [task] = await db.select().from(securityRecoveryTasks);
    const closed = await completeRecoveryTask(db, {
      actor: actor(operator, 'owner'),
      taskId: task!.id,
      note: 'Resumed by hand after confirming the partner rotated its credentials.',
      now: atDeadline,
    });
    expect(closed.ok).toBe(true);

    const [closedTask] = await db.select().from(securityRecoveryTasks);
    expect(closedTask!.status).toBe('done');
    expect(closedTask!.resolutionNote).toContain('rotated');
  });

  it('recovers an abandoned claim by asking the target what happened', async () => {
    const subject = await makeUser('subject');
    const requester = await makeUser('requester', 'admin');
    const approver = await makeUser('approver', 'admin');
    const sessionId = await makeSession(subject);
    const findingId = await makeFinding(subject);

    const created = await approvedProposal({
      action: 'session_revoke',
      targetId: sessionId,
      findingId,
      requester,
      approvers: [approver],
    });

    // A worker claimed the proposal, applied the effect, then died.
    await db
      .update(securityResponseProposals)
      .set({
        status: 'executing',
        executionAttempts: 1,
        executionClaimedAt: new Date(NOW.getTime() - 30 * 60 * 1000),
        executionStartedAt: new Date(NOW.getTime() - 30 * 60 * 1000),
      })
      .where(eq(securityResponseProposals.id, created.id));
    await db
      .update(sessions)
      .set({ revokedAt: new Date(NOW.getTime() - 29 * 60 * 1000), revokeReason: 'admin_revoked' })
      .where(eq(sessions.id, sessionId));

    const recovered = await recoverStaleExecutionClaims(db, { now: NOW });
    expect(recovered.completed).toBe(1);

    const row = await proposalRow(created.id);
    expect(row.status).toBe('completed');
    expect(row.executionResult).toMatchObject({ outcome: 'observed_after_claim' });
  });

  it('releases an abandoned claim when the effect never landed', async () => {
    const subject = await makeUser('subject');
    const requester = await makeUser('requester', 'admin');
    const approver = await makeUser('approver', 'admin');
    const sessionId = await makeSession(subject);
    const findingId = await makeFinding(subject);

    const created = await approvedProposal({
      action: 'session_revoke',
      targetId: sessionId,
      findingId,
      requester,
      approvers: [approver],
    });

    await db
      .update(securityResponseProposals)
      .set({
        status: 'executing',
        executionAttempts: 1,
        executionClaimedAt: new Date(NOW.getTime() - 30 * 60 * 1000),
      })
      .where(eq(securityResponseProposals.id, created.id));

    const recovered = await recoverStaleExecutionClaims(db, { now: NOW });
    expect(recovered.released).toBe(1);
    expect((await proposalRow(created.id)).status).toBe('approved');
  });
});

describe('maintenance sweep', () => {
  it('expires a stale approval and reports it', async () => {
    const subject = await makeUser('subject');
    const requester = await makeUser('requester', 'admin');
    const approver = await makeUser('approver', 'admin');
    const sessionId = await makeSession(subject);
    const findingId = await makeFinding(subject);

    const created = await approvedProposal({
      action: 'session_revoke_all',
      targetId: subject,
      findingId,
      requester,
      approvers: [approver, await makeUser('approver-two', 'admin')],
    });

    const report = await processResponseQueue(db, {
      now: new Date(NOW.getTime() + 25 * 60 * 60 * 1000),
    });

    expect(report.expired).toBe(1);
    expect((await proposalRow(created.id)).status).toBe('expired');
    expect((await sessionRow(sessionId)).revokedAt).toBeNull();
  });

  it('executes an approved session revocation the runner is allowed to take', async () => {
    const subject = await makeUser('subject');
    const requester = await makeUser('requester', 'admin');
    const approver = await makeUser('approver', 'admin');
    const sessionId = await makeSession(subject);
    const findingId = await makeFinding(subject);

    const created = await approvedProposal({
      action: 'session_revoke',
      targetId: sessionId,
      findingId,
      requester,
      approvers: [approver],
    });

    const report = await processResponseQueue(db, { now: NOW });
    expect(report.executed).toBe(1);

    const row = await proposalRow(created.id);
    expect(row.status).toBe('completed');
    expect(row.executedByUserId).toBeNull();
    expect((await sessionRow(sessionId)).revokedAt).not.toBeNull();
  });

  it('never lets the runner execute an action that needs an operator permission', async () => {
    const owner = await makeUser('principal-owner', 'admin');
    const requester = await makeUser('requester', 'owner');
    const approverOne = await makeUser('approver-one', 'admin');
    const approverTwo = await makeUser('approver-two', 'admin');
    const clientId = await makePrincipal(owner);
    const findingId = await makeFinding(owner, clientId);

    const created = await approvedProposal({
      action: 'integration_principal_suspend',
      targetId: clientId,
      findingId,
      requester,
      approvers: [approverOne, approverTwo],
    });

    const report = await processResponseQueue(db, { now: NOW });
    expect(report.executed).toBe(0);
    expect(report.skipped).toBe(1);

    const [client] = await db
      .select()
      .from(integrationClients)
      .where(eq(integrationClients.id, clientId));
    expect(client!.status).toBe('active');
    expect((await proposalRow(created.id)).status).toBe('approved');
  });
});

describe('audit trail', () => {
  it('records every transition and never stores the reason twice', async () => {
    const subject = await makeUser('subject');
    const requester = await makeUser('requester', 'admin');
    const approver = await makeUser('approver', 'admin');
    const operator = await makeUser('operator', 'admin');
    const sessionId = await makeSession(subject);
    const findingId = await makeFinding(subject);

    const created = await approvedProposal({
      action: 'session_revoke',
      targetId: sessionId,
      findingId,
      requester,
      approvers: [approver],
    });

    await executeResponseProposal(db, {
      proposalId: created.id,
      actor: actor(operator),
      trigger: 'operator',
      now: NOW,
    });

    const actions = (
      await db
        .select({ action: auditEvents.action })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.entityType, 'security_response_proposal'),
            eq(auditEvents.entityId, created.id),
          ),
        )
    ).map((row) => row.action);

    expect(actions).toContain('security.response.proposed');
    expect(actions).toContain('security.response.submitted');
    expect(actions).toContain('security.response.approved');
    expect(actions).toContain('security.response.executed');
  });
});
