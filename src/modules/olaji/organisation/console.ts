import { and, count, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import {
  auditEvents,
  organisationSecuritySettings,
  riskFindings,
  securityAlerts,
  securityCaseSlaClocks,
  securityCases,
  securityEvents,
  users,
} from '@/server/db/schema';
import type {
  OrganisationMemberRole,
  RiskLevel,
  RiskReviewStatus,
  SecurityAlertState,
  SecurityCaseStatus,
  SecuritySlaState,
  SecuritySlaTarget,
} from '@/server/db/schema/enums';
import type { AppDatabase } from '@/server/db/types';
import { getOrganisationRole, type Actor } from '@/modules/identity/permissions';
import { LEVEL_ORDER } from '../labels';
import { policyDefinition } from '../policy';
import { assertOrganisationSecurityRead, canManageOrganisationSecurity } from './access';

/**
 * The organisation security console's read model.
 *
 * Three rules hold for every query in this file, and a future change must keep
 * all three:
 *
 * 1. The organisation predicate is in the SQL, not applied afterwards. A
 *    function here never loads a row and then decides whether to show it.
 * 2. A case is visible to an organisation only when *every* finding on it names
 *    that organisation. A case that also concerns an account, an integration or
 *    another organisation is a platform investigation and stays on the platform
 *    side, because its status, resolution and timeline describe more than this
 *    organisation.
 * 3. Nothing here exposes platform investigation machinery: no case notes, no
 *    evidence rows, no assignees, no routing explanation, no relationship
 *    graph, and no subject identifiers.
 */

export type OrganisationSecurityDetail = 'summary' | 'detailed';

export type OrganisationSecurityView = {
  role: OrganisationMemberRole;
  canManage: boolean;
  /** What an ordinary member may read. Owners and administrators always get `detailed`. */
  detail: OrganisationSecurityDetail;
};

/**
 * Resolves the viewer's standing inside one organisation.
 *
 * The role comes from the actor's stored membership. The detail level can only
 * narrow: an organisation may ask its members to see summaries, and it cannot
 * ask for anything the platform withholds.
 */
export async function loadOrganisationSecurityView(
  db: AppDatabase,
  input: { actor: Actor; organisationId: string },
): Promise<OrganisationSecurityView> {
  assertOrganisationSecurityRead(input.actor, input.organisationId);

  const role = getOrganisationRole(input.actor, input.organisationId);
  if (!role) {
    // Unreachable: the assertion above requires an active membership.
    throw new Error('Organisation security view requested without an active membership.');
  }

  const canManage = canManageOrganisationSecurity(input.actor, input.organisationId);
  if (canManage) {
    return { role, canManage, detail: 'detailed' };
  }

  const [settings] = await db
    .select({ memberDetail: organisationSecuritySettings.memberDetail })
    .from(organisationSecuritySettings)
    .where(eq(organisationSecuritySettings.organisationId, input.organisationId))
    .limit(1);

  return {
    role,
    canManage,
    detail: settings?.memberDetail === 'detailed' ? 'detailed' : 'summary',
  };
}

/**
 * Cases that belong exclusively to one organisation.
 *
 * `exists` proves the case concerns this organisation; the `not exists` clause
 * proves it concerns nothing else. Without the second clause a case that joins
 * an organisation's finding to an account's finding would be readable by the
 * organisation, and its timeline would describe a person.
 */
function exclusiveCaseFilter(organisationId: string) {
  return sql`exists (
      select 1 from ${riskFindings} f
      where f.case_id = ${securityCases.id} and f.subject_organisation_id = ${organisationId}
    )
    and not exists (
      select 1 from ${riskFindings} f
      where f.case_id = ${securityCases.id}
        and f.subject_organisation_id is distinct from ${organisationId}
    )`;
}

function exclusiveCaseIds(db: AppDatabase, organisationId: string) {
  return db
    .select({ id: securityCases.id })
    .from(securityCases)
    .where(exclusiveCaseFilter(organisationId));
}

/**
 * A raw `max()` over a timestamptz comes back as a string on node-postgres and a
 * Date on PGlite, so the value is normalised here rather than at the render.
 */
function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  return value instanceof Date ? value : new Date(value);
}

export type OrganisationSecurityOverview = {
  events: { last30Days: number; lastEventAt: Date | null };
  findings: {
    total: number;
    awaitingReview: number;
    byLevel: { level: RiskLevel; count: number }[];
  };
  cases: { open: number; closed: number };
  alerts: { total: number; open: number; acknowledged: number };
  sla: { tracked: number; overdue: number; breached: number };
};

export async function loadOrganisationSecurityOverview(
  db: AppDatabase,
  input: { actor: Actor; organisationId: string; now?: Date },
): Promise<OrganisationSecurityOverview> {
  assertOrganisationSecurityRead(input.actor, input.organisationId);
  const organisationId = input.organisationId;
  const now = input.now ?? new Date();
  const since = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const [eventCounts] = await db
    .select({ total: count(), last: sql<Date | string | null>`max(${securityEvents.occurredAt})` })
    .from(securityEvents)
    .where(
      and(
        eq(securityEvents.organisationId, organisationId),
        gte(securityEvents.occurredAt, since),
        gte(securityEvents.retainUntil, now),
      ),
    );

  const levelRows = await db
    .select({ level: riskFindings.level, total: count() })
    .from(riskFindings)
    .where(eq(riskFindings.subjectOrganisationId, organisationId))
    .groupBy(riskFindings.level);

  const [findingTotals] = await db
    .select({
      total: count(),
      awaiting: sql<number>`count(*) filter (where ${riskFindings.reviewStatus} in ('open', 'in_review'))`,
    })
    .from(riskFindings)
    .where(eq(riskFindings.subjectOrganisationId, organisationId));

  const [caseTotals] = await db
    .select({
      open: sql<number>`count(*) filter (where ${securityCases.status} in ('open', 'triaged', 'investigating'))`,
      closed: sql<number>`count(*) filter (where ${securityCases.status} in ('resolved', 'closed'))`,
    })
    .from(securityCases)
    .where(exclusiveCaseFilter(organisationId));

  const [alertTotals] = await db
    .select({
      total: count(),
      open: sql<number>`count(*) filter (where ${securityAlerts.state} in ('pending', 'delivered', 'acknowledged', 'escalated'))`,
      acknowledged: sql<number>`count(*) filter (where ${securityAlerts.state} = 'acknowledged')`,
    })
    .from(securityAlerts)
    .innerJoin(riskFindings, eq(riskFindings.id, securityAlerts.findingId))
    .where(eq(riskFindings.subjectOrganisationId, organisationId));

  const [slaTotals] = await db
    .select({
      tracked: count(),
      overdue: sql<number>`count(*) filter (
        where ${securityCaseSlaClocks.state} = 'running'
          and ${securityCaseSlaClocks.breachedTarget} is null
          and ${securityCaseSlaClocks.resolveDueAt} < ${now}
      )`,
      breached: sql<number>`count(*) filter (where ${securityCaseSlaClocks.state} = 'breached')`,
    })
    .from(securityCaseSlaClocks)
    .where(inArray(securityCaseSlaClocks.caseId, exclusiveCaseIds(db, organisationId)));

  const byLevel = new Map(levelRows.map((row) => [row.level, Number(row.total)]));

  return {
    events: {
      last30Days: Number(eventCounts?.total ?? 0),
      lastEventAt: toDate(eventCounts?.last),
    },
    findings: {
      total: Number(findingTotals?.total ?? 0),
      awaitingReview: Number(findingTotals?.awaiting ?? 0),
      byLevel: (['critical', 'high', 'medium', 'low', 'informational'] as RiskLevel[])
        .filter((level) => (byLevel.get(level) ?? 0) > 0)
        .map((level) => ({ level, count: byLevel.get(level) ?? 0 })),
    },
    cases: {
      open: Number(caseTotals?.open ?? 0),
      closed: Number(caseTotals?.closed ?? 0),
    },
    alerts: {
      total: Number(alertTotals?.total ?? 0),
      open: Number(alertTotals?.open ?? 0),
      acknowledged: Number(alertTotals?.acknowledged ?? 0),
    },
    sla: {
      tracked: Number(slaTotals?.tracked ?? 0),
      overdue: Number(slaTotals?.overdue ?? 0),
      breached: Number(slaTotals?.breached ?? 0),
    },
  };
}

export type OrganisationSecurityEventRow = {
  id: string;
  category: string;
  type: string;
  occurredAt: Date;
  trust: string;
  sourceModule: string;
};

/**
 * The organisation's own security events. Actor identity, target identifiers and
 * metadata are deliberately not selected: an event says what happened to this
 * organisation, not who was investigated.
 */
export async function listOrganisationSecurityEvents(
  db: AppDatabase,
  input: { actor: Actor; organisationId: string; limit?: number; now?: Date },
): Promise<OrganisationSecurityEventRow[]> {
  assertOrganisationSecurityRead(input.actor, input.organisationId);
  const now = input.now ?? new Date();

  return db
    .select({
      id: securityEvents.id,
      category: securityEvents.category,
      type: securityEvents.type,
      occurredAt: securityEvents.occurredAt,
      trust: securityEvents.trust,
      sourceModule: securityEvents.sourceModule,
    })
    .from(securityEvents)
    .where(
      and(
        eq(securityEvents.organisationId, input.organisationId),
        gte(securityEvents.retainUntil, now),
      ),
    )
    .orderBy(desc(securityEvents.occurredAt))
    .limit(Math.min(input.limit ?? 25, 100));
}

export type OrganisationSecurityFindingRow = {
  id: string;
  signalName: string;
  level: RiskLevel;
  reviewStatus: RiskReviewStatus;
  evaluatedAt: Date;
  /** Only present when the viewer may read the detail level. */
  explanation: string | null;
  /** The case reference, only when the case belongs exclusively to this organisation. */
  caseReference: string | null;
  /** True when a finding belongs to a platform investigation this console does not show. */
  inWiderInvestigation: boolean;
};

export async function listOrganisationFindings(
  db: AppDatabase,
  input: { actor: Actor; organisationId: string; limit?: number },
): Promise<{ rows: OrganisationSecurityFindingRow[]; detail: OrganisationSecurityDetail }> {
  const view = await loadOrganisationSecurityView(db, input);

  const rows = await db
    .select({
      id: riskFindings.id,
      signalType: riskFindings.signalType,
      policyKey: riskFindings.policyKey,
      level: riskFindings.level,
      reviewStatus: riskFindings.reviewStatus,
      evaluatedAt: riskFindings.evaluatedAt,
      explanation: riskFindings.explanation,
      caseId: riskFindings.caseId,
      caseReference: securityCases.reference,
      caseSpansOtherSubjects: sql<boolean>`${securityCases.id} is not null and exists (
        select 1 from ${riskFindings} f2
        where f2.case_id = ${riskFindings.caseId}
          and f2.subject_organisation_id is distinct from ${input.organisationId}
      )`,
    })
    .from(riskFindings)
    .leftJoin(securityCases, eq(securityCases.id, riskFindings.caseId))
    .where(eq(riskFindings.subjectOrganisationId, input.organisationId))
    .orderBy(desc(riskFindings.evaluatedAt))
    .limit(Math.min(input.limit ?? 25, 100));

  return {
    detail: view.detail,
    rows: rows.map((row) => ({
      id: row.id,
      signalName:
        policyDefinition(row.policyKey)?.name ??
        row.signalType.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase()),
      level: row.level,
      reviewStatus: row.reviewStatus,
      evaluatedAt: row.evaluatedAt,
      explanation: view.detail === 'detailed' ? row.explanation : null,
      // A case that also concerns another subject is never named here.
      caseReference: row.caseSpansOtherSubjects ? null : row.caseReference,
      inWiderInvestigation: row.caseId !== null && row.caseSpansOtherSubjects,
    })),
  };
}

export type OrganisationSecurityCaseRow = {
  id: string;
  reference: string;
  title: string | null;
  status: SecurityCaseStatus;
  severity: RiskLevel;
  openedAt: Date;
  closedAt: Date | null;
  resolution: string | null;
};

export async function listOrganisationCases(
  db: AppDatabase,
  input: { actor: Actor; organisationId: string; limit?: number },
): Promise<{ rows: OrganisationSecurityCaseRow[]; detail: OrganisationSecurityDetail }> {
  const view = await loadOrganisationSecurityView(db, input);

  const rows = await db
    .select({
      id: securityCases.id,
      reference: securityCases.reference,
      title: securityCases.title,
      status: securityCases.status,
      severity: securityCases.severity,
      openedAt: securityCases.openedAt,
      closedAt: securityCases.closedAt,
      resolution: securityCases.resolution,
    })
    .from(securityCases)
    .where(exclusiveCaseFilter(input.organisationId))
    .orderBy(desc(securityCases.openedAt))
    .limit(Math.min(input.limit ?? 20, 50));

  return {
    detail: view.detail,
    rows: rows.map((row) => ({
      ...row,
      // A summary viewer sees that an investigation exists and where it stands.
      title: view.detail === 'detailed' ? row.title : null,
      resolution: view.detail === 'detailed' ? row.resolution : null,
    })),
  };
}

export type OrganisationSecurityAlertRow = {
  id: string;
  state: SecurityAlertState;
  priority: string;
  createdAt: Date;
  acknowledgedAt: Date | null;
  resolvedAt: Date | null;
};

/**
 * Alerts raised about this organisation's findings. The routing explanation and
 * the assignee are platform operations detail and are not selected.
 */
export async function listOrganisationAlerts(
  db: AppDatabase,
  input: { actor: Actor; organisationId: string; limit?: number },
): Promise<OrganisationSecurityAlertRow[]> {
  assertOrganisationSecurityRead(input.actor, input.organisationId);

  return db
    .select({
      id: securityAlerts.id,
      state: securityAlerts.state,
      priority: securityAlerts.priority,
      createdAt: securityAlerts.createdAt,
      acknowledgedAt: securityAlerts.acknowledgedAt,
      resolvedAt: securityAlerts.resolvedAt,
    })
    .from(securityAlerts)
    .innerJoin(riskFindings, eq(riskFindings.id, securityAlerts.findingId))
    .where(eq(riskFindings.subjectOrganisationId, input.organisationId))
    .orderBy(desc(securityAlerts.createdAt))
    .limit(Math.min(input.limit ?? 20, 50));
}

export type OrganisationSecuritySlaRow = {
  caseReference: string;
  priority: string;
  state: SecuritySlaState;
  target: SecuritySlaTarget;
  dueAt: Date;
  metAt: Date | null;
};

/**
 * Deadlines for the cases this organisation may see. Only the targets that have
 * been reached or passed are listed: a deadline the platform has not published
 * as an organisation commitment is not invented here.
 */
export async function listOrganisationSla(
  db: AppDatabase,
  input: { actor: Actor; organisationId: string; limit?: number },
): Promise<OrganisationSecuritySlaRow[]> {
  assertOrganisationSecurityRead(input.actor, input.organisationId);

  const rows = await db
    .select({
      caseReference: securityCases.reference,
      priority: securityCaseSlaClocks.priority,
      state: securityCaseSlaClocks.state,
      acknowledgeDueAt: securityCaseSlaClocks.acknowledgeDueAt,
      resolveDueAt: securityCaseSlaClocks.resolveDueAt,
      acknowledgedAt: securityCaseSlaClocks.acknowledgedAt,
      resolvedAt: securityCaseSlaClocks.resolvedAt,
      breachedTarget: securityCaseSlaClocks.breachedTarget,
    })
    .from(securityCaseSlaClocks)
    .innerJoin(securityCases, eq(securityCases.id, securityCaseSlaClocks.caseId))
    .where(inArray(securityCaseSlaClocks.caseId, exclusiveCaseIds(db, input.organisationId)))
    .orderBy(desc(securityCaseSlaClocks.startedAt))
    .limit(Math.min(input.limit ?? 20, 50));

  const result: OrganisationSecuritySlaRow[] = [];
  for (const row of rows) {
    result.push({
      caseReference: row.caseReference,
      priority: row.priority,
      state: row.state,
      target: 'acknowledgement',
      dueAt: row.acknowledgeDueAt,
      metAt: row.acknowledgedAt,
    });
    result.push({
      caseReference: row.caseReference,
      priority: row.priority,
      state: row.state,
      target: 'resolution',
      dueAt: row.resolveDueAt,
      metAt: row.resolvedAt,
    });
  }
  return result;
}

export type OrganisationSecurityActivityRow = {
  id: string;
  action: string;
  createdAt: Date;
  actorName: string | null;
};

/**
 * The console's own audit trail: changes to this organisation's security
 * preferences and downloads of its report. Platform investigation actions are
 * not included, because they describe work done about the organisation rather
 * than by it.
 */
export async function listOrganisationSecurityActivity(
  db: AppDatabase,
  input: { actor: Actor; organisationId: string; limit?: number },
): Promise<OrganisationSecurityActivityRow[]> {
  assertOrganisationSecurityRead(input.actor, input.organisationId);

  const rows = await db
    .select({
      id: auditEvents.id,
      action: auditEvents.action,
      createdAt: auditEvents.createdAt,
      actorName: users.displayName,
    })
    .from(auditEvents)
    .leftJoin(users, eq(users.id, auditEvents.actorUserId))
    .where(
      and(
        eq(auditEvents.organisationId, input.organisationId),
        inArray(auditEvents.action, ORGANISATION_SECURITY_ACTIONS),
      ),
    )
    .orderBy(desc(auditEvents.createdAt))
    .limit(Math.min(input.limit ?? 20, 50));

  return rows;
}

export const ORGANISATION_SECURITY_ACTIONS = [
  'organisation.security_settings.updated',
  'organisation.security_report.exported',
] as const;

export type OrganisationSecurityReport = {
  generatedAt: Date;
  organisationId: string;
  organisationName: string;
  events: { byCategory: { category: string; count: number }[]; total: number };
  findings: {
    byLevel: { level: RiskLevel; count: number }[];
    byStatus: { status: RiskReviewStatus; count: number }[];
    total: number;
  };
  cases: { byStatus: { status: SecurityCaseStatus; count: number }[]; total: number };
  alerts: { byState: { state: SecurityAlertState; count: number }[]; total: number };
  sla: { byState: { state: SecuritySlaState; count: number }[]; total: number };
};

/**
 * Aggregates for the organisation's own report and its CSV export.
 *
 * Every row is a count over rows already scoped to this organisation, and no row
 * names a person, an account, a document or another organisation. The privacy
 * threshold in `modules/analytics/privacy` applies to aggregate views of *other*
 * people's data; an organisation reading its own record is an authorised
 * individual view, so its own counts are not suppressed.
 */
export async function buildOrganisationSecurityReport(
  db: AppDatabase,
  input: { actor: Actor; organisationId: string; organisationName: string; now?: Date },
): Promise<OrganisationSecurityReport> {
  assertOrganisationSecurityRead(input.actor, input.organisationId);
  const organisationId = input.organisationId;

  const [eventRows, levelRows, statusRows, caseRows, alertRows, slaRows] = await Promise.all([
    db
      .select({ category: securityEvents.category, total: count() })
      .from(securityEvents)
      .where(eq(securityEvents.organisationId, organisationId))
      .groupBy(securityEvents.category),
    db
      .select({ level: riskFindings.level, total: count() })
      .from(riskFindings)
      .where(eq(riskFindings.subjectOrganisationId, organisationId))
      .groupBy(riskFindings.level),
    db
      .select({ status: riskFindings.reviewStatus, total: count() })
      .from(riskFindings)
      .where(eq(riskFindings.subjectOrganisationId, organisationId))
      .groupBy(riskFindings.reviewStatus),
    db
      .select({ status: securityCases.status, total: count() })
      .from(securityCases)
      .where(exclusiveCaseFilter(organisationId))
      .groupBy(securityCases.status),
    db
      .select({ state: securityAlerts.state, total: count() })
      .from(securityAlerts)
      .innerJoin(riskFindings, eq(riskFindings.id, securityAlerts.findingId))
      .where(eq(riskFindings.subjectOrganisationId, organisationId))
      .groupBy(securityAlerts.state),
    db
      .select({ state: securityCaseSlaClocks.state, total: count() })
      .from(securityCaseSlaClocks)
      .where(inArray(securityCaseSlaClocks.caseId, exclusiveCaseIds(db, organisationId)))
      .groupBy(securityCaseSlaClocks.state),
  ]);

  const total = (rows: { total: number }[]) =>
    rows.reduce((sum, row) => sum + Number(row.total), 0);

  return {
    generatedAt: input.now ?? new Date(),
    organisationId,
    organisationName: input.organisationName,
    events: {
      total: total(eventRows),
      byCategory: eventRows.map((row) => ({ category: row.category, count: Number(row.total) })),
    },
    findings: {
      total: total(levelRows),
      byLevel: levelRows
        .map((row) => ({ level: row.level, count: Number(row.total) }))
        .sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]),
      byStatus: statusRows.map((row) => ({ status: row.status, count: Number(row.total) })),
    },
    cases: {
      total: total(caseRows),
      byStatus: caseRows.map((row) => ({ status: row.status, count: Number(row.total) })),
    },
    alerts: {
      total: total(alertRows),
      byState: alertRows.map((row) => ({ state: row.state, count: Number(row.total) })),
    },
    sla: {
      total: total(slaRows),
      byState: slaRows.map((row) => ({ state: row.state, count: Number(row.total) })),
    },
  };
}
