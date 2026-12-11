import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  auditEvents,
  notifications,
  organisationMembers,
  organisationSecuritySettings,
  organisations,
  riskFindings,
  securityAlerts,
  securityCaseSlaClocks,
  securityCases,
  securityEvents,
  users,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { AuthorisationError, type Actor } from '@/modules/identity/permissions';
import {
  buildOrganisationSecurityReport,
  listOrganisationAlerts,
  listOrganisationCases,
  listOrganisationFindings,
  listOrganisationSecurityActivity,
  listOrganisationSecurityEvents,
  listOrganisationSla,
  loadOrganisationSecurityOverview,
  loadOrganisationSecurityView,
} from '@/modules/olaji/organisation/console';
import {
  loadOrganisationSecuritySettings,
  updateOrganisationSecuritySettings,
} from '@/modules/olaji/organisation/settings';
import { notifyOrganisationOfFinding } from '@/modules/olaji/organisation/notify';
import { resolveMemberOrganisationSlugs } from '@/modules/notifications/links';
import { createTestDatabase } from './support';

/**
 * OLAJI Prompt 8: the organisation security console and tenant isolation,
 * against a real database.
 *
 * The point of this file is the negative space. Each test builds two
 * organisations that look alike, then proves the console for one of them cannot
 * see, count, link to or export a single row belonging to the other — including
 * when a case deliberately joins the two.
 */

let db: AppDatabase;
let close: () => Promise<void>;
let counter = 0;

const NOW = new Date('2026-06-01T10:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

function key(label: string): string {
  counter += 1;
  return `${label}:${counter}`;
}

async function makeUser(label: string, platformRole: Actor['platformRole'] = 'member') {
  const [row] = await db
    .insert(users)
    .values({
      email: `${label}+${counter}@tenant.test`,
      displayName: label,
      status: 'active',
      platformRole,
    })
    .returning({ id: users.id });
  return row!.id;
}

async function makeOrganisation(label: string, ownerUserId: string) {
  counter += 1;
  const [row] = await db
    .insert(organisations)
    .values({
      name: label,
      slug: `${label.toLowerCase()}-${counter}`,
      type: 'sme',
      countryCode: 'NG',
      createdByUserId: ownerUserId,
    })
    .returning({ id: organisations.id, slug: organisations.slug });
  return row!;
}

async function addMember(
  organisationId: string,
  userId: string,
  role: 'owner' | 'admin' | 'member' | 'reviewer' = 'member',
  status: 'active' | 'invited' | 'suspended' | 'removed' = 'active',
) {
  await db.insert(organisationMembers).values({
    organisationId,
    userId,
    role,
    status,
    joinedAt: status === 'active' ? NOW : null,
  });
}

function actorFor(
  userId: string,
  memberships: {
    organisationId: string;
    role: 'owner' | 'admin' | 'member' | 'reviewer';
    status?: 'active' | 'suspended';
  }[] = [],
  platformRole: Actor['platformRole'] = 'member',
): Actor {
  return {
    userId,
    platformRole,
    memberships: memberships.map((membership) => ({
      organisationId: membership.organisationId,
      role: membership.role,
      status: membership.status ?? 'active',
    })),
  };
}

async function makeEvent(organisationId: string | null, occurredAt = NOW) {
  counter += 1;
  const [row] = await db
    .insert(securityEvents)
    .values({
      eventKey: `tenant-test-event-${counter}`,
      category: 'account',
      type: 'account.organisation_updated',
      occurredAt,
      organisationId,
      sourceModule: 'test',
      retainUntil: new Date(occurredAt.getTime() + 365 * DAY),
    })
    .returning({ id: securityEvents.id });
  return row!.id;
}

async function makeFinding(input: {
  subjectOrganisationId?: string | null;
  subjectUserId?: string | null;
  caseId?: string | null;
  level?: 'informational' | 'low' | 'medium' | 'high' | 'critical';
}) {
  const [row] = await db
    .insert(riskFindings)
    .values({
      findingKey: key('finding'),
      signalType: 'repeated_failed_sign_in',
      level: input.level ?? 'high',
      severity: 3,
      confidence: 80,
      explanation: 'Twelve failed sign-in attempts were recorded inside ten minutes.',
      subjectUserId: input.subjectUserId ?? null,
      subjectOrganisationId: input.subjectOrganisationId ?? null,
      caseId: input.caseId ?? null,
      policyKey: 'olaji.repeated_failed_sign_in',
      policyVersion: 1,
      evaluatedAt: NOW,
    })
    .returning({ id: riskFindings.id });
  return row!.id;
}

async function makeCase(
  input: { title?: string; status?: 'open' | 'investigating' | 'resolved' } = {},
) {
  counter += 1;
  const [row] = await db
    .insert(securityCases)
    .values({
      reference: `OLAJI-${String(counter).padStart(6, '0')}`,
      title: input.title ?? 'Repeated sign-in failures',
      status: input.status ?? 'open',
      severity: 'high',
      openedAt: NOW,
      resolution: input.status === 'resolved' ? 'Password reset and member confirmed.' : null,
      closedAt: input.status === 'resolved' ? NOW : null,
    })
    .returning({ id: securityCases.id, reference: securityCases.reference });
  return row!;
}

async function makeAlert(findingId: string, acknowledgedByUserId: string) {
  counter += 1;
  const [row] = await db
    .insert(securityAlerts)
    .values({
      reference: `ALERT-${String(counter).padStart(6, '0')}`,
      findingId,
      signalType: 'repeated_failed_sign_in',
      category: 'identity',
      level: 'high',
      severity: 3,
      confidence: 80,
      priority: 'high',
      state: 'acknowledged',
      routingPolicyKey: 'olaji.routing',
      routingPolicyVersion: 1,
      routingExplanation: 'High severity routes to the security queue.',
      acknowledgedAt: NOW,
      acknowledgedByUserId,
    })
    .returning({ id: securityAlerts.id });
  return row!.id;
}

async function makeClock(caseId: string) {
  const [row] = await db
    .insert(securityCaseSlaClocks)
    .values({
      caseId,
      priority: 'high',
      policyVersion: 1,
      policyKey: 'olaji.sla',
      startedAt: NOW,
      acknowledgeDueAt: new Date(NOW.getTime() + 60 * 60 * 1000),
      assignDueAt: new Date(NOW.getTime() + 2 * 60 * 60 * 1000),
      firstUpdateDueAt: new Date(NOW.getTime() + 4 * 60 * 60 * 1000),
      reviewDueAt: new Date(NOW.getTime() + 8 * 60 * 60 * 1000),
      escalateDueAt: new Date(NOW.getTime() + 12 * 60 * 60 * 1000),
      resolveDueAt: new Date(NOW.getTime() + 24 * 60 * 60 * 1000),
      acknowledgedAt: NOW,
      state: 'running',
    })
    .returning({ id: securityCaseSlaClocks.id });
  return row!.id;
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

describe('tenant isolation on the organisation console', () => {
  it('shows an organisation its own findings, alerts, deadlines and events, and none of the other tenant’s', async () => {
    const ownerA = await makeUser('owner-a');
    const ownerB = await makeUser('owner-b');
    const orgA = await makeOrganisation('Alpha', ownerA);
    const orgB = await makeOrganisation('Beta', ownerB);
    await addMember(orgA.id, ownerA, 'owner');
    await addMember(orgB.id, ownerB, 'owner');

    const findingA = await makeFinding({ subjectOrganisationId: orgA.id });
    const findingB = await makeFinding({ subjectOrganisationId: orgB.id });
    await makeAlert(findingA, ownerA);
    await makeAlert(findingB, ownerB);
    await makeEvent(orgA.id);
    await makeEvent(orgB.id);
    await makeEvent(null); // a platform event, belonging to no tenant

    const actorA = actorFor(ownerA, [{ organisationId: orgA.id, role: 'owner' }]);

    const findings = await listOrganisationFindings(db, {
      actor: actorA,
      organisationId: orgA.id,
    });
    expect(findings.rows.map((row) => row.id)).toEqual([findingA]);
    expect(findings.rows.some((row) => row.id === findingB)).toBe(false);

    const alerts = await listOrganisationAlerts(db, { actor: actorA, organisationId: orgA.id });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.state).toBe('acknowledged');

    const events = await listOrganisationSecurityEvents(db, {
      actor: actorA,
      organisationId: orgA.id,
    });
    expect(events).toHaveLength(1);
    expect(events[0]!.type).toBe('account.organisation_updated');

    const overview = await loadOrganisationSecurityOverview(db, {
      actor: actorA,
      organisationId: orgA.id,
      now: NOW,
    });
    expect(overview.findings.total).toBe(1);
    expect(overview.alerts.total).toBe(1);
    expect(overview.events.last30Days).toBe(1);
    // The module normalises the raw `max()` value: node-postgres returns a string
    // where PGlite returns a Date, and the console renders a Date.
    expect(overview.events.lastEventAt).toBeInstanceOf(Date);
  });

  it('refuses a member of another organisation, and a platform administrator with no membership', async () => {
    const ownerA = await makeUser('owner-a');
    const outsider = await makeUser('outsider');
    const platformAdmin = await makeUser('platform-admin', 'owner');
    const orgA = await makeOrganisation('Alpha', ownerA);
    await addMember(orgA.id, ownerA, 'owner');

    const outsiderActor = actorFor(outsider, []);
    const adminActor = actorFor(platformAdmin, [], 'owner');

    for (const actor of [outsiderActor, adminActor]) {
      await expect(
        loadOrganisationSecurityView(db, { actor, organisationId: orgA.id }),
      ).rejects.toBeInstanceOf(AuthorisationError);
      await expect(
        listOrganisationFindings(db, { actor, organisationId: orgA.id }),
      ).rejects.toBeInstanceOf(AuthorisationError);
      await expect(
        buildOrganisationSecurityReport(db, {
          actor,
          organisationId: orgA.id,
          organisationName: 'Alpha',
        }),
      ).rejects.toBeInstanceOf(AuthorisationError);
    }
  });

  it('refuses a suspended membership even when the role would allow it', async () => {
    const ownerA = await makeUser('owner-a');
    const suspended = await makeUser('suspended-admin');
    const orgA = await makeOrganisation('Alpha', ownerA);
    await addMember(orgA.id, ownerA, 'owner');
    await addMember(orgA.id, suspended, 'admin', 'suspended');

    const actor = actorFor(suspended, [
      { organisationId: orgA.id, role: 'admin', status: 'suspended' },
    ]);

    await expect(
      loadOrganisationSecurityView(db, { actor, organisationId: orgA.id }),
    ).rejects.toBeInstanceOf(AuthorisationError);
  });
});

describe('case visibility', () => {
  it('shows a case that concerns only this organisation, with its deadline and reference', async () => {
    const ownerA = await makeUser('owner-a');
    const orgA = await makeOrganisation('Alpha', ownerA);
    await addMember(orgA.id, ownerA, 'owner');

    const kase = await makeCase();
    await makeFinding({ subjectOrganisationId: orgA.id, caseId: kase.id });
    await makeClock(kase.id);

    const actor = actorFor(ownerA, [{ organisationId: orgA.id, role: 'owner' }]);

    const cases = await listOrganisationCases(db, { actor, organisationId: orgA.id });
    expect(cases.rows.map((row) => row.reference)).toEqual([kase.reference]);
    expect(cases.rows[0]!.title).toBe('Repeated sign-in failures');

    const sla = await listOrganisationSla(db, { actor, organisationId: orgA.id });
    expect(sla.map((row) => row.target)).toEqual(['acknowledgement', 'resolution']);
    expect(sla.every((row) => row.caseReference === kase.reference)).toBe(true);

    const findings = await listOrganisationFindings(db, { actor, organisationId: orgA.id });
    expect(findings.rows[0]!.caseReference).toBe(kase.reference);
    expect(findings.rows[0]!.inWiderInvestigation).toBe(false);
  });

  it('hides a case that joins this organisation to another subject, in both directions', async () => {
    const ownerA = await makeUser('owner-a');
    const ownerB = await makeUser('owner-b');
    const orgA = await makeOrganisation('Alpha', ownerA);
    const orgB = await makeOrganisation('Beta', ownerB);
    await addMember(orgA.id, ownerA, 'owner');
    await addMember(orgB.id, ownerB, 'owner');

    const shared = await makeCase({ title: 'Shared investigation' });
    await makeFinding({ subjectOrganisationId: orgA.id, caseId: shared.id });
    await makeFinding({ subjectOrganisationId: orgB.id, caseId: shared.id });
    await makeClock(shared.id);

    for (const [org, user] of [
      [orgA, ownerA],
      [orgB, ownerB],
    ] as const) {
      const actor = actorFor(user, [{ organisationId: org.id, role: 'owner' }]);

      const cases = await listOrganisationCases(db, { actor, organisationId: org.id });
      expect(cases.rows).toEqual([]);

      const sla = await listOrganisationSla(db, { actor, organisationId: org.id });
      expect(sla).toEqual([]);

      const findings = await listOrganisationFindings(db, { actor, organisationId: org.id });
      expect(findings.rows).toHaveLength(1);
      expect(findings.rows[0]!.caseReference).toBeNull();
      expect(findings.rows[0]!.inWiderInvestigation).toBe(true);
    }
  });

  it('hides a case whose only other subject is a person', async () => {
    const ownerA = await makeUser('owner-a');
    const subject = await makeUser('subject');
    const orgA = await makeOrganisation('Alpha', ownerA);
    await addMember(orgA.id, ownerA, 'owner');

    const mixed = await makeCase();
    await makeFinding({ subjectOrganisationId: orgA.id, caseId: mixed.id });
    await makeFinding({ subjectUserId: subject, caseId: mixed.id });

    const actor = actorFor(ownerA, [{ organisationId: orgA.id, role: 'owner' }]);
    const cases = await listOrganisationCases(db, { actor, organisationId: orgA.id });
    expect(cases.rows).toEqual([]);
  });

  it('hides a case whose only other finding has no subject at all', async () => {
    const ownerA = await makeUser('owner-a');
    const orgA = await makeOrganisation('Alpha', ownerA);
    await addMember(orgA.id, ownerA, 'owner');

    const mixed = await makeCase();
    await makeFinding({ subjectOrganisationId: orgA.id, caseId: mixed.id });
    await makeFinding({ caseId: mixed.id });

    const actor = actorFor(ownerA, [{ organisationId: orgA.id, role: 'owner' }]);
    const cases = await listOrganisationCases(db, { actor, organisationId: orgA.id });
    expect(cases.rows).toEqual([]);
  });
});

describe('what a member may read', () => {
  it('gives an ordinary member a summary by default and the full text when the organisation allows it', async () => {
    const ownerA = await makeUser('owner-a');
    const member = await makeUser('member');
    const orgA = await makeOrganisation('Alpha', ownerA);
    await addMember(orgA.id, ownerA, 'owner');
    await addMember(orgA.id, member, 'member');

    const kase = await makeCase({ title: 'Member-visible title' });
    await makeFinding({ subjectOrganisationId: orgA.id, caseId: kase.id });

    const ownerActor = actorFor(ownerA, [{ organisationId: orgA.id, role: 'owner' }]);
    const memberActor = actorFor(member, [{ organisationId: orgA.id, role: 'member' }]);

    const summary = await listOrganisationFindings(db, {
      actor: memberActor,
      organisationId: orgA.id,
    });
    expect(summary.detail).toBe('summary');
    expect(summary.rows[0]!.explanation).toBeNull();

    const summaryCases = await listOrganisationCases(db, {
      actor: memberActor,
      organisationId: orgA.id,
    });
    expect(summaryCases.rows[0]!.title).toBeNull();
    expect(summaryCases.rows[0]!.reference).toBe(kase.reference);

    const ownerView = await listOrganisationFindings(db, {
      actor: ownerActor,
      organisationId: orgA.id,
    });
    expect(ownerView.detail).toBe('detailed');
    expect(ownerView.rows[0]!.explanation).toContain('failed sign-in');

    const updated = await updateOrganisationSecuritySettings(db, {
      actor: ownerActor,
      organisationId: orgA.id,
      values: { contactUserId: null, notifyNewFindings: true, memberDetail: 'detailed' },
    });
    expect(updated.ok).toBe(true);

    const detailed = await listOrganisationFindings(db, {
      actor: memberActor,
      organisationId: orgA.id,
    });
    expect(detailed.detail).toBe('detailed');
    expect(detailed.rows[0]!.explanation).toContain('failed sign-in');
  });

  it('does not let a reviewer read the console', async () => {
    const ownerA = await makeUser('owner-a');
    const reviewer = await makeUser('reviewer');
    const orgA = await makeOrganisation('Alpha', ownerA);
    await addMember(orgA.id, ownerA, 'owner');
    await addMember(orgA.id, reviewer, 'reviewer');

    const actor = actorFor(reviewer, [{ organisationId: orgA.id, role: 'reviewer' }]);
    await expect(
      loadOrganisationSecurityView(db, { actor, organisationId: orgA.id }),
    ).rejects.toBeInstanceOf(AuthorisationError);
  });
});

describe('security preferences', () => {
  it('reports defaults before anything is saved', async () => {
    const ownerA = await makeUser('owner-a');
    const orgA = await makeOrganisation('Alpha', ownerA);
    await addMember(orgA.id, ownerA, 'owner');

    const actor = actorFor(ownerA, [{ organisationId: orgA.id, role: 'owner' }]);
    const settings = await loadOrganisationSecuritySettings(db, {
      actor,
      organisationId: orgA.id,
    });
    expect(settings).toMatchObject({
      contactUserId: null,
      notifyNewFindings: true,
      memberDetail: 'summary',
      isDefault: true,
    });
  });

  it('refuses a change from a member and accepts one from an owner, with an audit trail', async () => {
    const ownerA = await makeUser('owner-a');
    const member = await makeUser('member');
    const orgA = await makeOrganisation('Alpha', ownerA);
    await addMember(orgA.id, ownerA, 'owner');
    await addMember(orgA.id, member, 'member');

    const memberActor = actorFor(member, [{ organisationId: orgA.id, role: 'member' }]);
    await expect(
      updateOrganisationSecuritySettings(db, {
        actor: memberActor,
        organisationId: orgA.id,
        values: { contactUserId: null, notifyNewFindings: false, memberDetail: 'summary' },
      }),
    ).rejects.toBeInstanceOf(AuthorisationError);

    const ownerActor = actorFor(ownerA, [{ organisationId: orgA.id, role: 'owner' }]);
    const result = await updateOrganisationSecuritySettings(db, {
      actor: ownerActor,
      organisationId: orgA.id,
      values: { contactUserId: member, notifyNewFindings: false, memberDetail: 'summary' },
    });
    expect(result).toEqual({ ok: true, changed: true });

    const [row] = await db
      .select()
      .from(organisationSecuritySettings)
      .where(eq(organisationSecuritySettings.organisationId, orgA.id));
    expect(row!.contactUserId).toBe(member);
    expect(row!.notifyNewFindings).toBe(false);

    const audit = await db
      .select({ action: auditEvents.action, organisationId: auditEvents.organisationId })
      .from(auditEvents)
      .where(eq(auditEvents.organisationId, orgA.id));
    expect(audit.map((event) => event.action)).toContain('organisation.security_settings.updated');

    const activity = await listOrganisationSecurityActivity(db, {
      actor: ownerActor,
      organisationId: orgA.id,
    });
    expect(activity[0]!.action).toBe('organisation.security_settings.updated');
  });

  it('refuses a security contact who is not an active member of this organisation', async () => {
    const ownerA = await makeUser('owner-a');
    const ownerB = await makeUser('owner-b');
    const invited = await makeUser('invited');
    const orgA = await makeOrganisation('Alpha', ownerA);
    const orgB = await makeOrganisation('Beta', ownerB);
    await addMember(orgA.id, ownerA, 'owner');
    await addMember(orgA.id, invited, 'member', 'invited');
    await addMember(orgB.id, ownerB, 'owner');

    const actor = actorFor(ownerA, [{ organisationId: orgA.id, role: 'owner' }]);

    const otherTenant = await updateOrganisationSecuritySettings(db, {
      actor,
      organisationId: orgA.id,
      values: { contactUserId: ownerB, notifyNewFindings: true, memberDetail: 'summary' },
    });
    expect(otherTenant).toMatchObject({ ok: false, code: 'invalid_contact' });

    const notYetJoined = await updateOrganisationSecuritySettings(db, {
      actor,
      organisationId: orgA.id,
      values: { contactUserId: invited, notifyNewFindings: true, memberDetail: 'summary' },
    });
    expect(notYetJoined).toMatchObject({ ok: false, code: 'invalid_contact' });

    const rows = await db
      .select()
      .from(organisationSecuritySettings)
      .where(eq(organisationSecuritySettings.organisationId, orgA.id));
    expect(rows).toEqual([]);
  });

  it('rejects an unknown detail level rather than storing it', async () => {
    const ownerA = await makeUser('owner-a');
    const orgA = await makeOrganisation('Alpha', ownerA);
    await addMember(orgA.id, ownerA, 'owner');

    const actor = actorFor(ownerA, [{ organisationId: orgA.id, role: 'owner' }]);
    const result = await updateOrganisationSecuritySettings(db, {
      actor,
      organisationId: orgA.id,
      values: { contactUserId: null, notifyNewFindings: true, memberDetail: 'everything' },
    });
    expect(result).toMatchObject({ ok: false, code: 'invalid_input' });
  });
});

describe('organisation notifications', () => {
  it('writes an in-app notification for the chosen contact, and none when notifications are off', async () => {
    const ownerA = await makeUser('owner-a');
    const contact = await makeUser('contact');
    const orgA = await makeOrganisation('Alpha', ownerA);
    await addMember(orgA.id, ownerA, 'owner');
    await addMember(orgA.id, contact, 'admin');

    const finding = await makeFinding({ subjectOrganisationId: orgA.id });

    // No settings row yet: nothing is written.
    expect(
      await notifyOrganisationOfFinding(db, { organisationId: orgA.id, findingId: finding }),
    ).toBe(false);

    await updateOrganisationSecuritySettings(db, {
      actor: actorFor(ownerA, [{ organisationId: orgA.id, role: 'owner' }]),
      organisationId: orgA.id,
      values: { contactUserId: contact, notifyNewFindings: true, memberDetail: 'summary' },
    });

    expect(
      await notifyOrganisationOfFinding(db, { organisationId: orgA.id, findingId: finding }),
    ).toBe(true);

    const rows = await db
      .select({ userId: notifications.userId, type: notifications.type, body: notifications.body })
      .from(notifications)
      .where(eq(notifications.userId, contact));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.type).toBe('security.organisation_finding');
    expect(rows[0]!.body).not.toContain('failed sign-in');

    await updateOrganisationSecuritySettings(db, {
      actor: actorFor(ownerA, [{ organisationId: orgA.id, role: 'owner' }]),
      organisationId: orgA.id,
      values: { contactUserId: contact, notifyNewFindings: false, memberDetail: 'summary' },
    });

    expect(
      await notifyOrganisationOfFinding(db, { organisationId: orgA.id, findingId: finding }),
    ).toBe(false);
    const after = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(eq(notifications.userId, contact));
    expect(after).toHaveLength(1);
  });
});

describe('report and links', () => {
  it('aggregates only this organisation, and names nobody', async () => {
    const ownerA = await makeUser('owner-a');
    const ownerB = await makeUser('owner-b');
    const orgA = await makeOrganisation('Alpha', ownerA);
    const orgB = await makeOrganisation('Beta', ownerB);
    await addMember(orgA.id, ownerA, 'owner');
    await addMember(orgB.id, ownerB, 'owner');

    await makeFinding({ subjectOrganisationId: orgA.id, level: 'high' });
    await makeFinding({ subjectOrganisationId: orgA.id, level: 'low' });
    await makeFinding({ subjectOrganisationId: orgB.id, level: 'critical' });
    await makeEvent(orgA.id);
    await makeEvent(orgB.id);
    await makeEvent(orgB.id);

    const actor = actorFor(ownerA, [{ organisationId: orgA.id, role: 'owner' }]);
    const report = await buildOrganisationSecurityReport(db, {
      actor,
      organisationId: orgA.id,
      organisationName: orgA.slug,
      now: NOW,
    });

    expect(report.findings.total).toBe(2);
    expect(report.findings.byLevel).toEqual([
      { level: 'high', count: 1 },
      { level: 'low', count: 1 },
    ]);
    expect(report.events.total).toBe(1);
    expect(report.cases.total).toBe(0);
    expect(report.alerts.total).toBe(0);

    const serialised = JSON.stringify(report);
    expect(serialised).not.toContain(orgB.id);
    expect(serialised).not.toContain('owner-b');
  });

  it('links only to organisations where the reader is still an active member', async () => {
    const ownerA = await makeUser('owner-a');
    const left = await makeUser('left');
    const orgA = await makeOrganisation('Alpha', ownerA);
    const orgB = await makeOrganisation('Beta', ownerA);
    await addMember(orgA.id, ownerA, 'owner');
    await addMember(orgB.id, ownerA, 'member', 'removed');

    const slugs = await resolveMemberOrganisationSlugs(db, {
      actor: actorFor(ownerA, []),
      organisationIds: [orgA.id, orgB.id],
    });

    expect(slugs.get(orgA.id)).toBe(orgA.slug);
    expect(slugs.has(orgB.id)).toBe(false);
    expect(left).toBeTruthy();
  });

  it('does not count an event whose retention has passed', async () => {
    const ownerA = await makeUser('owner-a');
    const orgA = await makeOrganisation('Alpha', ownerA);
    await addMember(orgA.id, ownerA, 'owner');

    counter += 1;
    await db.insert(securityEvents).values({
      eventKey: `tenant-test-expired-${counter}`,
      category: 'abuse',
      type: 'abuse.rate_limit_exceeded',
      occurredAt: new Date(NOW.getTime() - 40 * DAY),
      organisationId: orgA.id,
      sourceModule: 'test',
      retainUntil: new Date(NOW.getTime() - DAY),
    });

    const actor = actorFor(ownerA, [{ organisationId: orgA.id, role: 'owner' }]);
    const events = await listOrganisationSecurityEvents(db, { actor, organisationId: orgA.id });
    expect(events).toEqual([]);

    const overview = await loadOrganisationSecurityOverview(db, {
      actor,
      organisationId: orgA.id,
      now: NOW,
    });
    expect(overview.events.last30Days).toBe(0);
  });
});
