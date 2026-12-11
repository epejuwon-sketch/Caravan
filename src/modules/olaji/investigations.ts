import { and, asc, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { riskFindings, securityCaseActivity, securityCases, users } from '@/server/db/schema';
import { securityCaseEscalations, securityCaseSlaClocks } from '@/server/db/schema/investigation';
import type { RiskLevel, SecurityCaseStatus } from '@/server/db/schema/enums';
import type { AppDatabase } from '@/server/db/types';
import type { Actor } from '@/modules/identity/permissions';
import { canReadSecurity } from './access';
import { judgeClock } from './sla/clock';
import { slaPriorityForSeverity, type SlaStatus } from './sla/policy';

/**
 * Investigation reads: deadlines, workload and ageing.
 *
 * Everything here is a bounded query over persisted rows. Nothing is estimated,
 * sampled or extrapolated, and an empty result is reported as empty rather than
 * filled with a placeholder. Workload counts are operational facts about a
 * queue; this module deliberately does not rank people or score performance.
 */

export type InvestigationFilter = {
  status?: SecurityCaseStatus;
  priority?: 'urgent' | 'high' | 'normal' | 'low';
  assignedToUserId?: string;
  unassignedOnly?: boolean;
  sinceDays?: number;
  limit?: number;
};

export type InvestigationRow = {
  caseId: string;
  reference: string;
  title: string;
  status: SecurityCaseStatus;
  severity: RiskLevel;
  priority: 'urgent' | 'high' | 'normal' | 'low';
  openedAt: Date;
  assignedToEmail: string | null;
  assignedAt: Date | null;
  slaState: SlaStatus['state'] | 'none';
  nextDueAt: Date | null;
  /** Milliseconds until the next deadline, judged at read time. Negative when late. */
  nextDueRemainingMs: number | null;
  nextDueTarget: string | null;
  breachedTargets: string[];
  pausedSeconds: number;
};

const OPEN_STATUSES: SecurityCaseStatus[] = ['open', 'triaged', 'investigating'];

/**
 * The two facts a clock judges that are not on the clock row: when a finding was
 * last reviewed, and when an escalation was first raised. Both are gathered in
 * one query each for the whole page, so a list of 200 cases costs two queries
 * rather than 400.
 */
async function slaFacts(
  db: AppDatabase,
  caseIds: readonly string[],
): Promise<{ reviewAt: Map<string, Date>; escalationAt: Map<string, Date> }> {
  const reviewAt = new Map<string, Date>();
  const escalationAt = new Map<string, Date>();
  if (caseIds.length === 0) return { reviewAt, escalationAt };

  const [reviews, escalations] = await Promise.all([
    db
      .select({
        caseId: riskFindings.caseId,
        first: sql<Date | null>`min(${riskFindings.reviewedAt})`,
      })
      .from(riskFindings)
      .where(inArray(riskFindings.caseId, [...caseIds]))
      .groupBy(riskFindings.caseId),
    db
      .select({
        clockId: securityCaseEscalations.clockId,
        first: sql<Date | null>`min(${securityCaseEscalations.raisedAt})`,
      })
      .from(securityCaseEscalations)
      .where(inArray(securityCaseEscalations.caseId, [...caseIds]))
      .groupBy(securityCaseEscalations.clockId),
  ]);

  for (const row of reviews) {
    if (row.caseId && row.first) reviewAt.set(row.caseId, new Date(row.first));
  }
  for (const row of escalations) {
    if (row.first) escalationAt.set(row.clockId, new Date(row.first));
  }
  return { reviewAt, escalationAt };
}

/**
 * Cases with their SLA judgement, for the queue and the dashboard.
 *
 * The judgement is computed from the clock plus the case's current facts, not
 * read from a cached column, so a row cannot show "on time" because a stale
 * evaluation said so.
 */
export async function listInvestigations(
  db: AppDatabase,
  input: { actor: Actor; filter?: InvestigationFilter; now?: Date },
): Promise<InvestigationRow[]> {
  if (!canReadSecurity(input.actor)) return [];
  const now = input.now ?? new Date();
  const filter = input.filter ?? {};
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 200);

  const conditions = [];
  if (filter.status) conditions.push(eq(securityCases.status, filter.status));
  if (filter.assignedToUserId) {
    conditions.push(eq(securityCases.assignedToUserId, filter.assignedToUserId));
  }
  if (filter.unassignedOnly) conditions.push(isNull(securityCases.assignedToUserId));
  if (filter.sinceDays) {
    conditions.push(
      gte(securityCases.openedAt, new Date(now.getTime() - filter.sinceDays * 86_400_000)),
    );
  }

  const rows = await db
    .select({
      caseId: securityCases.id,
      reference: securityCases.reference,
      title: securityCases.title,
      status: securityCases.status,
      severity: securityCases.severity,
      openedAt: securityCases.openedAt,
      closedAt: securityCases.closedAt,
      assignedAt: securityCases.assignedAt,
      assignedToEmail: users.email,
      clock: securityCaseSlaClocks,
    })
    .from(securityCases)
    .leftJoin(users, eq(users.id, securityCases.assignedToUserId))
    .leftJoin(securityCaseSlaClocks, eq(securityCaseSlaClocks.caseId, securityCases.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(securityCases.openedAt))
    .limit(limit);

  const facts = await slaFacts(
    db,
    rows.map((row) => row.caseId),
  );

  const mapped: InvestigationRow[] = [];
  for (const row of rows) {
    const priority = row.clock?.priority ?? slaPriorityForSeverity(row.severity);
    if (filter.priority && priority !== filter.priority) continue;

    if (!row.clock) {
      mapped.push({
        caseId: row.caseId,
        reference: row.reference,
        title: row.title,
        status: row.status,
        severity: row.severity,
        priority,
        openedAt: row.openedAt,
        assignedToEmail: row.assignedToEmail,
        assignedAt: row.assignedAt,
        slaState: 'none',
        nextDueAt: null,
        nextDueRemainingMs: null,
        nextDueTarget: null,
        breachedTargets: [],
        pausedSeconds: 0,
      });
      continue;
    }

    const status = judgeClock(row.clock, {
      caseStatus: row.status,
      closedAt: row.closedAt,
      assignedAt: row.assignedAt,
      firstUpdateAt: row.clock.firstUpdateAt,
      reviewAt: facts.reviewAt.get(row.caseId) ?? null,
      escalationAt: facts.escalationAt.get(row.clock.id) ?? null,
      now,
    });

    mapped.push({
      caseId: row.caseId,
      reference: row.reference,
      title: row.title,
      status: row.status,
      severity: row.severity,
      priority,
      openedAt: row.openedAt,
      assignedToEmail: row.assignedToEmail,
      assignedAt: row.assignedAt,
      slaState: status.state,
      nextDueAt: status.nextDue?.dueAt ?? null,
      nextDueRemainingMs: status.nextDue?.remainingMs ?? null,
      nextDueTarget: status.nextDue?.target ?? null,
      breachedTargets: status.breached,
      pausedSeconds: row.clock.pausedSeconds,
    });
  }

  return mapped;
}

export type WorkloadRow = {
  assignee: string;
  assigned: number;
  overdue: number;
  approaching: number;
};

export type WorkloadSummary = {
  unassigned: number;
  overdue: number;
  approaching: number;
  openCases: number;
  byAssignee: WorkloadRow[];
  byPriority: Record<'urgent' | 'high' | 'normal' | 'low', number>;
  ageing: {
    underOneDay: number;
    oneToSevenDays: number;
    sevenToThirtyDays: number;
    overThirtyDays: number;
  };
};

/**
 * Queue facts, not a league table. Per-assignee rows are ordered by volume only
 * so the busiest queue is visible; the dashboard never turns them into a
 * ranking, and the page says so.
 */
export async function workloadSummary(
  db: AppDatabase,
  input: { actor: Actor; now?: Date; limit?: number },
): Promise<WorkloadSummary> {
  const empty: WorkloadSummary = {
    unassigned: 0,
    overdue: 0,
    approaching: 0,
    openCases: 0,
    byAssignee: [],
    byPriority: { urgent: 0, high: 0, normal: 0, low: 0 },
    ageing: { underOneDay: 0, oneToSevenDays: 0, sevenToThirtyDays: 0, overThirtyDays: 0 },
  };
  if (!canReadSecurity(input.actor)) return empty;

  const now = input.now ?? new Date();
  const rows = await listInvestigations(db, {
    actor: input.actor,
    now,
    filter: { limit: Math.min(Math.max(input.limit ?? 200, 1), 200) },
  });

  const open = rows.filter((row) => OPEN_STATUSES.includes(row.status));
  const summary: WorkloadSummary = { ...empty, openCases: open.length };

  const byAssignee = new Map<string, WorkloadRow>();
  for (const row of open) {
    if (!row.assignedToEmail) {
      summary.unassigned += 1;
    } else {
      const entry = byAssignee.get(row.assignedToEmail) ?? {
        assignee: row.assignedToEmail,
        assigned: 0,
        overdue: 0,
        approaching: 0,
      };
      entry.assigned += 1;
      if (row.slaState === 'breached') entry.overdue += 1;
      if (row.nextDueAt && row.nextDueAt.getTime() - now.getTime() <= 24 * 3_600_000) {
        entry.approaching += 1;
      }
      byAssignee.set(row.assignedToEmail, entry);
    }

    if (row.slaState === 'breached') summary.overdue += 1;
    if (row.nextDueAt && row.nextDueAt.getTime() - now.getTime() <= 24 * 3_600_000) {
      summary.approaching += 1;
    }
    summary.byPriority[row.priority] += 1;

    const ageDays = (now.getTime() - row.openedAt.getTime()) / 86_400_000;
    if (ageDays < 1) summary.ageing.underOneDay += 1;
    else if (ageDays < 7) summary.ageing.oneToSevenDays += 1;
    else if (ageDays < 30) summary.ageing.sevenToThirtyDays += 1;
    else summary.ageing.overThirtyDays += 1;
  }

  summary.byAssignee = [...byAssignee.values()].sort((a, b) => b.assigned - a.assigned);
  return summary;
}

export type DeadlineRow = {
  caseId: string;
  reference: string;
  title: string;
  assignedToEmail: string | null;
  target: string;
  dueAt: Date;
  remainingMs: number;
  priority: 'urgent' | 'high' | 'normal' | 'low';
};

/**
 * The next deadline for every open case, soonest first. Used for "upcoming" and
 * "overdue" lists; the caller splits them by the sign of `remainingMs`.
 */
export async function upcomingDeadlines(
  db: AppDatabase,
  input: { actor: Actor; now?: Date; limit?: number },
): Promise<DeadlineRow[]> {
  if (!canReadSecurity(input.actor)) return [];
  const now = input.now ?? new Date();
  const limit = Math.min(Math.max(input.limit ?? 10, 1), 50);

  const rows = await db
    .select({
      caseId: securityCases.id,
      reference: securityCases.reference,
      title: securityCases.title,
      assignedToEmail: users.email,
      status: securityCases.status,
      clock: securityCaseSlaClocks,
    })
    .from(securityCaseSlaClocks)
    .innerJoin(securityCases, eq(securityCases.id, securityCaseSlaClocks.caseId))
    .leftJoin(users, eq(users.id, securityCases.assignedToUserId))
    .where(
      and(
        inArray(securityCases.status, OPEN_STATUSES),
        inArray(securityCaseSlaClocks.state, ['running', 'breached']),
      ),
    )
    .orderBy(asc(securityCaseSlaClocks.resolveDueAt))
    .limit(limit * 4);

  const facts = await slaFacts(
    db,
    rows.map((row) => row.caseId),
  );

  const deadlines: DeadlineRow[] = [];
  for (const row of rows) {
    const status = judgeClock(row.clock, {
      caseStatus: row.status,
      closedAt: null,
      assignedAt: row.clock.assignedAt,
      firstUpdateAt: row.clock.firstUpdateAt,
      reviewAt: facts.reviewAt.get(row.caseId) ?? null,
      escalationAt: facts.escalationAt.get(row.clock.id) ?? null,
      now,
    });

    const overdue = status.targets.find((target) => target.state === 'breached');
    const next = status.nextDue;
    if (overdue && overdue.state === 'breached') {
      deadlines.push({
        caseId: row.caseId,
        reference: row.reference,
        title: row.title,
        assignedToEmail: row.assignedToEmail,
        target: overdue.target,
        dueAt: overdue.dueAt,
        remainingMs: -overdue.lateMs,
        priority: row.clock.priority,
      });
    } else if (next) {
      deadlines.push({
        caseId: row.caseId,
        reference: row.reference,
        title: row.title,
        assignedToEmail: row.assignedToEmail,
        target: next.target,
        dueAt: next.dueAt,
        remainingMs: next.remainingMs,
        priority: row.clock.priority,
      });
    }
    if (deadlines.length >= limit) break;
  }

  return deadlines.sort((a, b) => a.remainingMs - b.remainingMs);
}

export type AssignmentHistoryRow = {
  caseId: string;
  reference: string;
  actorEmail: string | null;
  note: string | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
};

/** Who changed which case's owner, newest first. Read from the case timeline. */
export async function assignmentHistory(
  db: AppDatabase,
  input: { actor: Actor; caseId?: string; limit?: number },
): Promise<AssignmentHistoryRow[]> {
  if (!canReadSecurity(input.actor)) return [];
  const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);

  const conditions = [eq(securityCaseActivity.kind, 'assignment')];
  if (input.caseId) conditions.push(eq(securityCaseActivity.caseId, input.caseId));

  const rows = await db
    .select({
      caseId: securityCaseActivity.caseId,
      reference: securityCases.reference,
      actorEmail: users.email,
      note: securityCaseActivity.note,
      metadata: securityCaseActivity.metadata,
      createdAt: securityCaseActivity.createdAt,
    })
    .from(securityCaseActivity)
    .innerJoin(securityCases, eq(securityCases.id, securityCaseActivity.caseId))
    .leftJoin(users, eq(users.id, securityCaseActivity.actorUserId))
    .where(and(...conditions))
    .orderBy(desc(securityCaseActivity.createdAt))
    .limit(limit);

  return rows;
}

export type InvestigationOverview = {
  openCases: number;
  closedCases: number;
  casesWithFindings: number;
  slaBreached: number;
  slaRunning: number;
  slaMet: number;
  slaPaused: number;
  escalationsOpen: number;
};

/** Headline counts. Each is a `count(*)` over a real predicate. */
export async function investigationOverview(
  db: AppDatabase,
  input: { actor: Actor },
): Promise<InvestigationOverview> {
  const empty: InvestigationOverview = {
    openCases: 0,
    closedCases: 0,
    casesWithFindings: 0,
    slaBreached: 0,
    slaRunning: 0,
    slaMet: 0,
    slaPaused: 0,
    escalationsOpen: 0,
  };
  if (!canReadSecurity(input.actor)) return empty;

  const [cases, sla, escalations, findings] = await Promise.all([
    db
      .select({ status: securityCases.status, total: sql<number>`count(*)` })
      .from(securityCases)
      .groupBy(securityCases.status),
    db
      .select({ state: securityCaseSlaClocks.state, total: sql<number>`count(*)` })
      .from(securityCaseSlaClocks)
      .groupBy(securityCaseSlaClocks.state),
    db
      .select({ total: sql<number>`count(*)` })
      .from(securityCaseEscalations)
      .where(inArray(securityCaseEscalations.state, ['open', 'acknowledged'])),
    db
      .select({ total: sql<number>`count(distinct ${riskFindings.caseId})` })
      .from(riskFindings)
      .where(sql`${riskFindings.caseId} is not null`),
  ]);

  const overview = { ...empty };
  for (const row of cases) {
    if (row.status === 'resolved' || row.status === 'closed')
      overview.closedCases += Number(row.total);
    else overview.openCases += Number(row.total);
  }
  for (const row of sla) {
    if (row.state === 'breached') overview.slaBreached += Number(row.total);
    else if (row.state === 'running') overview.slaRunning += Number(row.total);
    else if (row.state === 'met') overview.slaMet += Number(row.total);
    else overview.slaPaused += Number(row.total);
  }
  overview.escalationsOpen = Number(escalations[0]?.total ?? 0);
  overview.casesWithFindings = Number(findings[0]?.total ?? 0);
  return overview;
}
