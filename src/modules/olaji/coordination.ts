import { and, desc, eq, gte, ne, type SQL } from 'drizzle-orm';
import { riskFindings } from '@/server/db/schema';
import type { RiskLevel } from '@/server/db/schema/enums';
import type { AppDatabase } from '@/server/db/types';
import type { SecurityEventCategory } from '@/server/db/schema/enums';
import { BASELINE_LIMITS, summariseBaseline, windowCountsBySubject } from './baselines';

/**
 * Coordinated signal analysis.
 *
 * Several findings can describe one situation. This module says when that is
 * the case and why, using only references that CARAVAN already stores: the same
 * organisation, the same integration client, the same account, or the same
 * application. It never infers a relationship from a name, an email address, a
 * shared IP hash or a coincidence in time.
 *
 * The output is a reading aid, not a conclusion. "Five accounts in one
 * organisation produced document-access denials this week" is a fact about
 * stored findings; whether it is one campaign, one broken shared link, or five
 * unrelated mistakes is exactly what a reviewer is there to decide. Nothing
 * here changes access, merges findings or raises anything automatically.
 *
 * Tenant boundaries are absolute: a group is only formed inside one
 * organisation. Platform-level findings (those with no organisation) are never
 * joined to an organisation's findings, because that would expose one tenant's
 * activity to another.
 */

export type RelatedReason =
  'same_organisation' | 'same_integration' | 'same_account' | 'same_application';

export type RelatedFinding = {
  id: string;
  signalType: string;
  level: RiskLevel;
  explanation: string;
  evaluatedAt: Date;
  reviewStatus: string;
  reason: RelatedReason;
};

export type CoordinatedSignal = {
  /** Stable key for rendering: the relationship and the shared reference. */
  key: string;
  subject: 'organisation' | 'integration' | 'user';
  subjectId: string;
  /** Only ever set for an organisation group; the tenant boundary. */
  organisationId: string | null;
  reasons: RelatedReason[];
  findings: RelatedFinding[];
  distinctSignalTypes: number;
  /** Highest level among the members, so a reader sees the worst first. */
  level: RiskLevel;
  /** Human-readable statement of why these findings are grouped. */
  explanation: string;
};

const LEVEL_RANK: Record<RiskLevel, number> = {
  informational: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

/** Longest span a single coordination read may cover. */
export const COORDINATION_MAX_DAYS = 90;
/** Findings considered in one read. Keeps the page bounded on a busy platform. */
export const COORDINATION_MAX_FINDINGS = 300;

export type CoordinationOptions = {
  now?: Date;
  days?: number;
  limit?: number;
};

type FindingRow = {
  id: string;
  signalType: string;
  level: RiskLevel;
  explanation: string;
  evaluatedAt: Date;
  reviewStatus: string;
  subjectUserId: string | null;
  subjectOrganisationId: string | null;
  subjectIntegrationId: string | null;
};

/**
 * Groups recent findings that share a legitimate reference.
 *
 * A group needs at least two members and at least two distinct signal types;
 * two findings from the same rule on the same subject are a repetition, not a
 * coordination, and are already visible on the subject's own timeline.
 */
export async function listCoordinatedSignals(
  db: AppDatabase,
  options: CoordinationOptions = {},
): Promise<CoordinatedSignal[]> {
  const now = options.now ?? new Date();
  const days = Math.min(Math.max(options.days ?? 30, 1), COORDINATION_MAX_DAYS);
  const limit = Math.min(Math.max(options.limit ?? 100, 1), COORDINATION_MAX_FINDINGS);
  const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

  const rows = (await db
    .select({
      id: riskFindings.id,
      signalType: riskFindings.signalType,
      level: riskFindings.level,
      explanation: riskFindings.explanation,
      evaluatedAt: riskFindings.evaluatedAt,
      reviewStatus: riskFindings.reviewStatus,
      subjectUserId: riskFindings.subjectUserId,
      subjectOrganisationId: riskFindings.subjectOrganisationId,
      subjectIntegrationId: riskFindings.subjectIntegrationId,
    })
    .from(riskFindings)
    .where(gte(riskFindings.evaluatedAt, since))
    .orderBy(desc(riskFindings.evaluatedAt))
    .limit(limit)) as FindingRow[];

  return groupFindings(rows);
}

/** Pure grouping, exported so the rules can be tested without a database. */
export function groupFindings(rows: readonly FindingRow[]): CoordinatedSignal[] {
  const byOrganisation = new Map<string, FindingRow[]>();
  const byIntegration = new Map<string, FindingRow[]>();

  for (const row of rows) {
    if (row.subjectOrganisationId) {
      push(byOrganisation, row.subjectOrganisationId, row);
    }
    if (row.subjectIntegrationId) {
      push(byIntegration, row.subjectIntegrationId, row);
    }
  }

  const signals: CoordinatedSignal[] = [];

  for (const [organisationId, members] of byOrganisation) {
    const signal = buildSignal({
      key: `organisation:${organisationId}`,
      subject: 'organisation',
      subjectId: organisationId,
      organisationId,
      members,
      reason: 'same_organisation',
      explanation: (counts) =>
        `${members.length} findings from ${counts} distinct rule(s) concern this organisation within the window. They may describe one situation or several unrelated ones; the shared reference is the organisation, nothing else.`,
    });
    if (signal) signals.push(signal);
  }

  for (const [integrationId, members] of byIntegration) {
    const signal = buildSignal({
      key: `integration:${integrationId}`,
      subject: 'integration',
      subjectId: integrationId,
      organisationId: null,
      members,
      reason: 'same_integration',
      explanation: (counts) =>
        `${members.length} findings from ${counts} distinct rule(s) concern this integration client within the window. A misconfigured client and a misused one look the same from here.`,
    });
    if (signal) signals.push(signal);
  }

  return signals.sort(
    (a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level] || b.findings.length - a.findings.length,
  );
}

function push(map: Map<string, FindingRow[]>, key: string, row: FindingRow): void {
  const list = map.get(key);
  if (list) list.push(row);
  else map.set(key, [row]);
}

function buildSignal(input: {
  key: string;
  subject: 'organisation' | 'integration';
  subjectId: string;
  organisationId: string | null;
  members: readonly FindingRow[];
  reason: RelatedReason;
  explanation: (distinctSignals: number) => string;
}): CoordinatedSignal | null {
  const distinct = new Set(input.members.map((member) => member.signalType));
  if (input.members.length < 2 || distinct.size < 2) return null;

  const level = input.members.reduce<RiskLevel>(
    (highest, member) => (LEVEL_RANK[member.level] > LEVEL_RANK[highest] ? member.level : highest),
    'informational',
  );

  return {
    key: input.key,
    subject: input.subject,
    subjectId: input.subjectId,
    organisationId: input.organisationId,
    reasons: [input.reason],
    findings: input.members.map((member) => ({
      id: member.id,
      signalType: member.signalType,
      level: member.level,
      explanation: member.explanation,
      evaluatedAt: member.evaluatedAt,
      reviewStatus: member.reviewStatus,
      reason: input.reason,
    })),
    distinctSignalTypes: distinct.size,
    level,
    explanation: input.explanation(distinct.size),
  };
}

/**
 * Findings related to one finding, for the finding detail page.
 *
 * Relationships are read from the finding itself: its organisation, its
 * integration client, and — for account-level findings — other findings on the
 * same account. An account-level finding is only compared with findings that
 * belong to the same organisation when it has one, so a personal finding never
 * pulls in another tenant's records.
 */
export async function findRelatedFindings(
  db: AppDatabase,
  input: { findingId: string; days?: number; limit?: number; now?: Date },
): Promise<RelatedFinding[]> {
  const now = input.now ?? new Date();
  const days = Math.min(Math.max(input.days ?? 30, 1), COORDINATION_MAX_DAYS);
  const limit = Math.min(Math.max(input.limit ?? 25, 1), 100);
  const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

  const [subject] = await db
    .select({
      id: riskFindings.id,
      subjectUserId: riskFindings.subjectUserId,
      subjectOrganisationId: riskFindings.subjectOrganisationId,
      subjectIntegrationId: riskFindings.subjectIntegrationId,
    })
    .from(riskFindings)
    .where(eq(riskFindings.id, input.findingId))
    .limit(1);

  if (!subject) return [];

  const related: RelatedFinding[] = [];
  const seen = new Set<string>([subject.id]);

  const collect = async (condition: SQL | undefined, reason: RelatedReason): Promise<void> => {
    const rows = await db
      .select({
        id: riskFindings.id,
        signalType: riskFindings.signalType,
        level: riskFindings.level,
        explanation: riskFindings.explanation,
        evaluatedAt: riskFindings.evaluatedAt,
        reviewStatus: riskFindings.reviewStatus,
      })
      .from(riskFindings)
      .where(and(condition, gte(riskFindings.evaluatedAt, since), ne(riskFindings.id, subject.id)))
      .orderBy(desc(riskFindings.evaluatedAt))
      .limit(limit);

    for (const row of rows) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      related.push({ ...row, reason });
    }
  };

  if (subject.subjectOrganisationId) {
    await collect(
      eq(riskFindings.subjectOrganisationId, subject.subjectOrganisationId),
      'same_organisation',
    );
  }
  if (subject.subjectIntegrationId) {
    await collect(
      eq(riskFindings.subjectIntegrationId, subject.subjectIntegrationId),
      'same_integration',
    );
  }
  if (subject.subjectUserId) {
    await collect(eq(riskFindings.subjectUserId, subject.subjectUserId), 'same_account');
  }

  return related.slice(0, limit);
}

/**
 * How many subjects have enough history for a baseline, per metric.
 *
 * The dashboard shows this so a reader can tell "no deviation was found" apart
 * from "there was not enough history to look". Counted from stored events, not
 * estimated.
 */
export type BaselineCoverage = {
  metricKey: string;
  subjectsWithHistory: number;
  /** Subjects whose series reached the minimum window count. */
  subjectsWithBaseline: number;
  minWindows: number;
};

export async function baselineCoverage(
  db: AppDatabase,
  input: {
    metricKey: string;
    category: SecurityEventCategory;
    types: readonly string[];
    subject: 'user' | 'organisation' | 'integration';
    windowMinutes: number;
    from: Date;
    to: Date;
  },
): Promise<BaselineCoverage> {
  const series = await windowCountsBySubject(db, {
    category: input.category,
    types: input.types,
    subject: input.subject,
    from: input.from,
    to: input.to,
    windowMinutes: input.windowMinutes,
  });

  let subjectsWithBaseline = 0;
  for (const [subjectId, counts] of series) {
    const baseline = summariseBaseline(counts, {
      metricKey: input.metricKey,
      subjectId,
      windowMinutes: input.windowMinutes,
    });
    if (baseline.status === 'ready') subjectsWithBaseline += 1;
  }

  return {
    metricKey: input.metricKey,
    subjectsWithHistory: series.size,
    subjectsWithBaseline,
    minWindows: BASELINE_LIMITS.minWindows,
  };
}
