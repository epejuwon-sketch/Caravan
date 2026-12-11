import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditEvents,
  integrationClients,
  organisations,
  riskFindingEvidence,
  riskFindings,
  securityCaseActivity,
  securityCases,
  securityEventProcessing,
  securityEvents,
  securityPolicies,
  users,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import type { Actor } from '@/modules/identity/permissions';
import { AuthorisationError } from '@/modules/identity/permissions';
import { syncSecurityEventsFromAudit } from '@/modules/olaji/from-audit';
import { recordSecurityEvent } from '@/modules/olaji/events';
import { runRiskEvaluation } from '@/modules/olaji/risk';
import { openCase } from '@/modules/olaji/cases';
import {
  addCaseNote,
  assignCase,
  attachFindingToCase,
  detachFindingFromCase,
  getCase,
  listCaseQueue,
  listUnattachedFindings,
  transitionCase,
  updateCaseSeverity,
} from '@/modules/olaji/case-workflow';
import { createTestDatabase } from './support';

/**
 * OLAJI milestone 2: detection over real audit actions, and the investigation
 * workflow. Fixtures are minimal and named, so a failure points at the rule or
 * the transition that broke rather than at an anonymous blob of data.
 */

let db: AppDatabase;
let close: () => Promise<void>;
let counter = 0;

function key(label = 'event'): string {
  counter += 1;
  return `test:${label}:${counter}`;
}

/**
 * Users are not deleted between tests (other fixtures reference them), so each
 * address gets a unique suffix. The display name stays stable and readable.
 */
async function makeUser(label: string, platformRole: 'member' | 'admin' = 'member') {
  counter += 1;
  const email = `${label}+${counter}@test.dev`;
  const [row] = await db
    .insert(users)
    .values({ email, displayName: label, status: 'active', platformRole })
    .returning({ id: users.id });
  return row!.id;
}

async function makeOrganisation(name: string) {
  counter += 1;
  const [row] = await db
    .insert(organisations)
    .values({ name, slug: `${name}-${counter}`, type: 'sme', countryCode: 'NG' })
    .returning({ id: organisations.id });
  return row!.id;
}

function adminActor(userId: string): Actor {
  return { userId, platformRole: 'admin', memberships: [] };
}

function memberActor(userId: string): Actor {
  return { userId, platformRole: 'member', memberships: [] };
}

/** Records an authoritative security event directly, as a module would. */
async function event(input: {
  category: 'identity' | 'account' | 'document' | 'payment' | 'application' | 'integration';
  type: string;
  actorUserId?: string | null;
  organisationId?: string | null;
  actorIntegrationId?: string | null;
  occurredAt?: Date;
}) {
  return recordSecurityEvent(db, {
    eventKey: key(input.type),
    category: input.category,
    type: input.type,
    occurredAt: input.occurredAt ?? new Date(),
    actorUserId: input.actorUserId ?? null,
    organisationId: input.organisationId ?? null,
    actorIntegrationId: input.actorIntegrationId ?? null,
    sourceModule: 'test',
    trust: 'authoritative',
  });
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
  await db.delete(securityCaseActivity);
  await db.delete(riskFindingEvidence);
  await db.delete(riskFindings);
  await db.delete(securityCases);
  await db.delete(securityEventProcessing);
  await db.delete(securityEvents);
  await db.delete(securityPolicies);
  await db.delete(auditEvents);
});

describe('audit translation of the new actions', () => {
  it('translates a document access refusal and keeps actor and target', async () => {
    const userId = await makeUser('denied-reader');
    const [audit] = await db
      .insert(auditEvents)
      .values({
        actorType: 'user',
        actorUserId: userId,
        action: 'document.access_denied',
        entityType: 'document',
        entityId: null,
        metadata: { reason: 'not_authorised' },
      })
      .returning({ id: auditEvents.id });

    const report = await syncSecurityEventsFromAudit(db, { since: new Date(0) });
    expect(report.inserted).toBe(1);

    const [stored] = await db
      .select()
      .from(securityEvents)
      .where(eq(securityEvents.eventKey, `audit:${audit!.id}`));
    expect(stored?.type).toBe('document.access_denied');
    expect(stored?.actorUserId).toBe(userId);
    expect(stored?.sourceModule).toBe('audit');
    expect(stored?.trust).toBe('authoritative');
  });

  it('preserves the organisation on a membership change', async () => {
    const userId = await makeUser('member');
    const organisationId = await makeOrganisation('tenant-alpha');
    await db.insert(auditEvents).values({
      actorType: 'user',
      actorUserId: userId,
      action: 'organisation.member_role_changed',
      entityType: 'organisation',
      entityId: organisationId,
      organisationId,
      metadata: { from: 'member', to: 'admin' },
    });

    await syncSecurityEventsFromAudit(db, { since: new Date(0) });
    const [stored] = await db
      .select()
      .from(securityEvents)
      .where(eq(securityEvents.type, 'account.member_role_changed'));
    expect(stored?.organisationId).toBe(organisationId);
    expect(stored?.targetId).toBe(organisationId);
  });

  it('ignores an action outside the translation table', async () => {
    await db.insert(auditEvents).values({
      actorType: 'user',
      action: 'taxonomy.category_updated',
      entityType: 'category',
      metadata: {},
    });
    const report = await syncSecurityEventsFromAudit(db, { since: new Date(0) });
    expect(report.scanned).toBe(0);
    expect(await db.select().from(securityEvents)).toHaveLength(0);
  });

  it('does not duplicate an audit row that is translated twice', async () => {
    const userId = await makeUser('twice');
    await db.insert(auditEvents).values({
      actorType: 'user',
      actorUserId: userId,
      action: 'billing.checkout.started',
      entityType: 'subscription',
      metadata: {},
    });

    const first = await syncSecurityEventsFromAudit(db, { since: new Date(0) });
    const second = await syncSecurityEventsFromAudit(db, { since: new Date(0) });
    expect(first.inserted).toBe(1);
    expect(second.inserted).toBe(0);
    // The row is filtered out of the second scan, so it is never re-read.
    expect(second.scanned).toBe(0);
    expect(await db.select().from(securityEvents)).toHaveLength(1);
  });
});

describe('detection rules', () => {
  it('leaves a quiet account alone', async () => {
    const userId = await makeUser('quiet');
    for (let index = 0; index < 2; index += 1) {
      await event({
        category: 'identity',
        type: 'identity.password_reset_requested',
        actorUserId: userId,
      });
    }

    const report = await runRiskEvaluation(db);
    expect(report.findingsCreated).toBe(0);
    expect(await db.select().from(riskFindings)).toHaveLength(0);
  });

  it('raises one finding when recovery requests cross the threshold', async () => {
    const userId = await makeUser('lockedout');
    for (let index = 0; index < 3; index += 1) {
      await event({
        category: 'identity',
        type:
          index === 0
            ? 'identity.email_verification_requested'
            : 'identity.password_reset_requested',
        actorUserId: userId,
      });
    }

    const report = await runRiskEvaluation(db);
    expect(report.findingsCreated).toBe(1);

    const [finding] = await db.select().from(riskFindings);
    expect(finding?.signalType).toBe('repeated_account_recovery_request');
    expect(finding?.level).toBe('low');
    expect(finding?.subjectUserId).toBe(userId);
    expect(finding?.severity).toBe(2);
    expect(finding?.confidence).toBe(60);
    expect(finding?.explanation).toContain('3 account-recovery requests');

    const evidence = await db
      .select()
      .from(riskFindingEvidence)
      .where(eq(riskFindingEvidence.findingId, finding!.id));
    expect(evidence).toHaveLength(3);
  });

  it("counts one organisation's ownership changes without touching another", async () => {
    const noisy = await makeOrganisation('takeover-target');
    const quiet = await makeOrganisation('quiet-org');

    for (let index = 0; index < 2; index += 1) {
      await event({
        category: 'account',
        type: 'account.ownership_transferred',
        organisationId: noisy,
      });
    }
    await event({
      category: 'account',
      type: 'account.ownership_transferred',
      organisationId: quiet,
    });

    await runRiskEvaluation(db);

    const findings = await db.select().from(riskFindings);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.signalType).toBe('repeated_organisation_ownership_change');
    expect(findings[0]?.subjectOrganisationId).toBe(noisy);
    expect(findings[0]?.subjectUserId).toBeNull();
    expect(findings[0]?.level).toBe('medium');
  });

  it('counts refused document reads per account', async () => {
    const actor = await makeUser('prober');
    const bystander = await makeUser('bystander');
    for (let index = 0; index < 3; index += 1) {
      await event({ category: 'document', type: 'document.access_denied', actorUserId: actor });
    }
    await event({ category: 'document', type: 'document.access_denied', actorUserId: bystander });

    await runRiskEvaluation(db);
    const findings = await db.select().from(riskFindings);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.signalType).toBe('repeated_document_access_denial');
    expect(findings[0]?.subjectUserId).toBe(actor);
  });

  it('treats one tampered integration request as worth a look', async () => {
    const owner = await makeUser('integration-owner', 'admin');
    const [client] = await db
      .insert(integrationClients)
      .values({ name: 'Tamper Client', slug: `tamper-${counter++}`, ownerUserId: owner })
      .returning({ id: integrationClients.id });

    await event({
      category: 'integration',
      type: 'integration.action_tampered',
      actorIntegrationId: client!.id,
    });

    await runRiskEvaluation(db);
    const [finding] = await db.select().from(riskFindings);
    expect(finding?.signalType).toBe('repeated_integration_payload_mismatch');
    expect(finding?.level).toBe('medium');
    expect(finding?.severity).toBe(4);
    expect(finding?.subjectIntegrationId).toBe(client!.id);
  });

  it('records nothing the second time the same window is evaluated', async () => {
    const userId = await makeUser('repeat');
    for (let index = 0; index < 3; index += 1) {
      await event({
        category: 'identity',
        type: 'identity.password_reset_requested',
        actorUserId: userId,
      });
    }

    const first = await runRiskEvaluation(db);
    const second = await runRiskEvaluation(db);
    expect(first.findingsCreated).toBe(1);
    expect(second.findingsCreated).toBe(0);
    expect(await db.select().from(riskFindings)).toHaveLength(1);
  });

  it('leaves no failed processing rows and drains the derived event on the next pass', async () => {
    const userId = await makeUser('recover');
    for (let index = 0; index < 3; index += 1) {
      await event({
        category: 'identity',
        type: 'identity.password_reset_requested',
        actorUserId: userId,
      });
    }
    await runRiskEvaluation(db);

    // The finding writes its own derived event, which was not in the batch this
    // pass read; it waits for the next one rather than being lost.
    const first = await db.select().from(securityEventProcessing);
    expect(first.some((row) => row.status === 'failed')).toBe(false);
    expect(first.every((row) => row.attempts === 0)).toBe(true);
    expect(first.filter((row) => row.status === 'pending')).toHaveLength(1);

    await runRiskEvaluation(db);
    const second = await db.select().from(securityEventProcessing);
    expect(second.every((row) => row.status === 'processed')).toBe(true);
  });
});

describe('investigation workflow', () => {
  async function seedCaseWithFinding() {
    const admin = await makeUser('investigator', 'admin');
    const subject = await makeUser('subject');
    for (let index = 0; index < 3; index += 1) {
      await event({
        category: 'identity',
        type: 'identity.password_reset_requested',
        actorUserId: subject,
      });
    }
    await runRiskEvaluation(db);
    const [finding] = await db.select().from(riskFindings);
    const opened = await openCase(db, {
      actor: adminActor(admin),
      title: 'Recovery pressure review',
      summary: 'Three resets in one day.',
      findingIds: [finding!.id],
    });
    if (!opened.ok) throw new Error(opened.message);
    return { admin, subject, finding: finding!, caseId: opened.id, reference: opened.reference };
  }

  it('opens a case at the severity of its findings and records the opening', async () => {
    const { caseId, admin } = await seedCaseWithFinding();
    const detail = await getCase(db, caseId);
    expect(detail?.severity).toBe('low');
    expect(detail?.status).toBe('open');
    expect(detail?.findings).toHaveLength(1);
    expect(detail?.activity[0]?.kind).toBe('opened');
    expect(detail?.activity[0]?.actorUserId).toBe(admin);
  });

  it('walks a case through triage, investigation, resolution and closure', async () => {
    const { admin, caseId } = await seedCaseWithFinding();
    const actor = adminActor(admin);

    expect(
      (
        await transitionCase(db, {
          actor,
          caseId,
          to: 'triaged',
          note: 'Triage: read the evidence.',
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await transitionCase(db, {
          actor,
          caseId,
          to: 'investigating',
          note: 'Speaking to the account holder.',
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await transitionCase(db, {
          actor,
          caseId,
          to: 'resolved',
          note: 'Account holder confirmed they were locked out.',
        })
      ).ok,
    ).toBe(true);
    expect(
      (await transitionCase(db, { actor, caseId, to: 'closed', note: 'No further action.' })).ok,
    ).toBe(true);

    const detail = await getCase(db, caseId);
    expect(detail?.status).toBe('closed');
    expect(detail?.closedAt).not.toBeNull();
    expect(detail?.resolution).toContain('No further action');
    expect(detail?.activity.filter((entry) => entry.kind === 'resolution')).toHaveLength(2);
  });

  it('refuses a status change with no reason and a jump that skips the work', async () => {
    const { admin, caseId } = await seedCaseWithFinding();
    const actor = adminActor(admin);

    const noReason = await transitionCase(db, { actor, caseId, to: 'triaged', note: 'short' });
    expect(noReason.ok).toBe(false);

    const skip = await transitionCase(db, {
      actor,
      caseId,
      to: 'resolved',
      note: 'Resolving without investigating.',
    });
    expect(skip).toMatchObject({ ok: false, code: 'conflict' });

    const stillOpen = await getCase(db, caseId);
    expect(stillOpen?.status).toBe('open');
  });

  it('clears the closure when a case is reopened, keeping the history', async () => {
    const { admin, caseId } = await seedCaseWithFinding();
    const actor = adminActor(admin);
    await transitionCase(db, { actor, caseId, to: 'triaged', note: 'Triage complete.' });
    await transitionCase(db, { actor, caseId, to: 'investigating', note: 'Opening the enquiry.' });
    await transitionCase(db, { actor, caseId, to: 'resolved', note: 'First pass found nothing.' });
    await transitionCase(db, {
      actor,
      caseId,
      to: 'investigating',
      note: 'New evidence arrived from the provider.',
    });

    const detail = await getCase(db, caseId);
    expect(detail?.status).toBe('investigating');
    expect(detail?.closedAt).toBeNull();
    expect(detail?.resolution).toBeNull();
    expect(detail?.activity.some((entry) => entry.kind === 'resolution')).toBe(true);
  });

  it('assigns only to a person who can read security records', async () => {
    const { admin, caseId } = await seedCaseWithFinding();
    const member = await makeUser('outsider');
    const actor = adminActor(admin);

    const refused = await assignCase(db, {
      actor,
      caseId,
      assigneeUserId: member,
      note: 'Handing this to someone without access.',
    });
    expect(refused).toMatchObject({ ok: false, code: 'invalid' });

    const assigned = await assignCase(db, {
      actor,
      caseId,
      assigneeUserId: admin,
      note: 'Taking this one myself.',
    });
    expect(assigned.ok).toBe(true);

    const detail = await getCase(db, caseId);
    expect(detail?.assignedToUserId).toBe(admin);
    expect(detail?.assignedAt).not.toBeNull();
  });

  it('keeps notes and severity changes on the timeline with their actor', async () => {
    const { admin, caseId } = await seedCaseWithFinding();
    const actor = adminActor(admin);

    await addCaseNote(db, {
      actor,
      caseId,
      body: 'Checked the reset emails; all went to the same inbox.',
    });
    await updateCaseSeverity(db, {
      actor,
      caseId,
      severity: 'high',
      note: 'Subject reported an unfamiliar login from abroad.',
    });

    const detail = await getCase(db, caseId);
    const note = detail?.activity.find((entry) => entry.kind === 'note');
    const severity = detail?.activity.find((entry) => entry.kind === 'severity_change');
    expect(note?.note).toContain('same inbox');
    expect(note?.actorEmail).toMatch(/^investigator\+\d+@test\.dev$/);
    expect(severity?.metadata).toMatchObject({ from: 'low', to: 'high' });
    expect(detail?.severity).toBe('high');
  });

  it('attaches and detaches findings without lowering the case severity', async () => {
    const { admin, caseId } = await seedCaseWithFinding();
    const actor = adminActor(admin);

    // A reviewer has already judged this case serious.
    await updateCaseSeverity(db, {
      actor,
      caseId,
      severity: 'high',
      note: 'Subject confirmed an unfamiliar login from abroad.',
    });

    const subject = await makeUser('second-subject');
    for (let index = 0; index < 3; index += 1) {
      await event({ category: 'document', type: 'document.access_denied', actorUserId: subject });
    }
    await runRiskEvaluation(db);
    const [minor] = await db
      .select()
      .from(riskFindings)
      .where(eq(riskFindings.signalType, 'repeated_document_access_denial'));
    expect(minor?.level).toBe('low');

    const attached = await attachFindingToCase(db, {
      actor,
      caseId,
      findingId: minor!.id,
      note: 'Same person also probed document ids.',
    });
    expect(attached.ok).toBe(true);

    const raised = await getCase(db, caseId);
    expect(raised?.severity).toBe('high');
    expect(raised?.findings).toHaveLength(2);

    const detached = await detachFindingFromCase(db, {
      actor,
      caseId,
      findingId: minor!.id,
      note: 'Different person; belongs on its own case.',
    });
    expect(detached.ok).toBe(true);

    const after = await getCase(db, caseId);
    expect(after?.findings).toHaveLength(1);
    expect(after?.severity).toBe('high');
    const [unlinked] = await db.select().from(riskFindings).where(eq(riskFindings.id, minor!.id));
    expect(unlinked?.caseId).toBeNull();
  });

  it('refuses case work from a member, even for a case they can name', async () => {
    const { caseId } = await seedCaseWithFinding();
    const member = await makeUser('member-attacker');

    await expect(
      transitionCase(db, {
        actor: memberActor(member),
        caseId,
        to: 'triaged',
        note: 'Trying to move a case I cannot see.',
      }),
    ).rejects.toBeInstanceOf(AuthorisationError);

    await expect(
      addCaseNote(db, {
        actor: memberActor(member),
        caseId,
        body: 'Reading a case I should not see.',
      }),
    ).rejects.toBeInstanceOf(AuthorisationError);

    const detail = await getCase(db, caseId);
    expect(detail?.status).toBe('open');
  });

  it('writes one audit event per change, naming the previous and new state', async () => {
    const { admin, caseId } = await seedCaseWithFinding();
    const actor = adminActor(admin);
    await transitionCase(db, { actor, caseId, to: 'triaged', note: 'Triage complete.' });
    await addCaseNote(db, { actor, caseId, body: 'Called the account holder; no answer.' });

    const rows = await db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.entityType, 'security_case'), eq(auditEvents.entityId, caseId)));

    const actions = rows.map((row) => row.action).sort();
    expect(actions).toContain('security.case.opened');
    expect(actions).toContain('security.case.status_changed');
    expect(actions).toContain('security.case.note_added');

    const status = rows.find((row) => row.action === 'security.case.status_changed');
    expect(status?.metadata).toMatchObject({ from: 'open', to: 'triaged' });
    expect(status?.actorUserId).toBe(admin);

    // The note's text never reaches the audit trail.
    const note = rows.find((row) => row.action === 'security.case.note_added');
    expect(JSON.stringify(note?.metadata)).not.toContain('Called the account holder');
  });

  it('filters the queue by status and lists only unattached findings', async () => {
    const { admin, caseId, finding } = await seedCaseWithFinding();
    const actor = adminActor(admin);
    await transitionCase(db, { actor, caseId, to: 'triaged', note: 'Triage complete.' });

    const triaged = await listCaseQueue(db, { status: 'triaged' });
    expect(triaged.map((row) => row.id)).toEqual([caseId]);
    expect(await listCaseQueue(db, { status: 'closed' })).toEqual([]);

    const unattached = await listUnattachedFindings(db);
    expect(unattached.map((row) => row.id)).not.toContain(finding.id);
  });
});
