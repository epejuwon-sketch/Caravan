import { and, desc, eq, gte, inArray, ne, or, sql } from 'drizzle-orm';
import { riskFindings, securityCaseActivity, securityCases } from '@/server/db/schema';
import { securityCaseRelationships } from '@/server/db/schema/investigation';
import type { SecurityCaseRelationshipType } from '@/server/db/schema/enums';
import type { AppDatabase } from '@/server/db/types';
import type { Actor } from '@/modules/identity/permissions';
import { assertSecurityManage } from './access';
import { canonicalPair, verifyRelationshipClaim } from './relationships';

/**
 * Deterministic cross-case correlation.
 *
 * The rules read structured references only: subject account, subject
 * organisation, integration principal, source event and signal type. There is no
 * model, no similarity score and no inference of identity. A candidate is
 * produced only when at least one verified reference is shared, and it is stored
 * as `suggested` — inert until a person confirms it.
 *
 * Every query is bounded by a time window, a case limit and a finding limit, and
 * runs over the indexes on `risk_findings.subject_*` and `case_id`.
 */

/** How far back correlation looks, in days. */
export const CORRELATION_WINDOW_DAYS = 90;
/** Two cases this close together with the same subject and signal are duplicates. */
export const DUPLICATE_WINDOW_DAYS = 7;

export type CorrelationCandidate = {
  caseId: string;
  reference: string;
  title: string;
  status: string;
  openedAt: Date;
  type: SecurityCaseRelationshipType;
  rationale: string;
  shared: string;
};

export type CorrelationReport = {
  casesExamined: number;
  candidates: number;
  inserted: number;
  dryRun: boolean;
  details: { caseReference: string; relatedReference: string; type: string }[];
};

const MAX_CASES_PER_PASS = 50;
const MAX_CANDIDATES_PER_CASE = 25;
const MAX_FINDINGS_PER_CASE = 200;

type SubjectProfile = {
  userIds: string[];
  organisationIds: string[];
  integrationIds: string[];
  eventIds: string[];
  signalTypes: string[];
  earliestFindingAt: Date | null;
};

/** The references a case's findings carry, bounded. */
async function profileOf(db: Pick<AppDatabase, 'select'>, caseId: string): Promise<SubjectProfile> {
  const rows = await db
    .select({
      subjectUserId: riskFindings.subjectUserId,
      subjectOrganisationId: riskFindings.subjectOrganisationId,
      subjectIntegrationId: riskFindings.subjectIntegrationId,
      eventId: riskFindings.eventId,
      signalType: riskFindings.signalType,
      evaluatedAt: riskFindings.evaluatedAt,
    })
    .from(riskFindings)
    .where(eq(riskFindings.caseId, caseId))
    .limit(MAX_FINDINGS_PER_CASE);

  const profile: SubjectProfile = {
    userIds: [],
    organisationIds: [],
    integrationIds: [],
    eventIds: [],
    signalTypes: [],
    earliestFindingAt: null,
  };
  const users = new Set<string>();
  const orgs = new Set<string>();
  const integrations = new Set<string>();
  const events = new Set<string>();
  const signals = new Set<string>();

  for (const row of rows) {
    if (row.subjectUserId) users.add(row.subjectUserId);
    if (row.subjectOrganisationId) orgs.add(row.subjectOrganisationId);
    if (row.subjectIntegrationId) integrations.add(row.subjectIntegrationId);
    if (row.eventId) events.add(row.eventId);
    signals.add(row.signalType);
    if (!profile.earliestFindingAt || row.evaluatedAt < profile.earliestFindingAt) {
      profile.earliestFindingAt = row.evaluatedAt;
    }
  }

  return {
    ...profile,
    userIds: [...users],
    organisationIds: [...orgs],
    integrationIds: [...integrations],
    eventIds: [...events],
    signalTypes: [...signals],
  };
}

/**
 * Chooses the strongest rule that the shared references actually support.
 *
 * `duplicate` beats `same_subject` only when the two cases share a subject *and*
 * a signal *and* were opened within a week. Nothing here ever produces
 * `shared_finding` or `operator_defined`: a shared event is already covered by
 * the subject rule, and an operator judgement cannot be generated.
 */
function classify(input: {
  shared: 'account' | 'organisation' | 'integration';
  sharedSignals: string[];
  openedAt: Date;
  otherOpenedAt: Date;
  otherStatus: string;
  otherClosedAt: Date | null;
}): { type: SecurityCaseRelationshipType; rationale: string } {
  const gapDays = Math.abs(input.openedAt.getTime() - input.otherOpenedAt.getTime()) / 86_400_000;
  const laterOpenedAfterClosure =
    input.otherClosedAt !== null && input.openedAt.getTime() > input.otherClosedAt.getTime();

  if (
    input.shared === 'account' &&
    input.sharedSignals.length > 0 &&
    gapDays <= DUPLICATE_WINDOW_DAYS
  ) {
    return {
      type: 'duplicate',
      rationale: `Both cases contain findings about the same account with the same signal (${input.sharedSignals[0]}), opened ${Math.max(1, Math.round(gapDays))} day(s) apart. Possible duplicate; a person decides.`,
    };
  }

  if (input.shared === 'account' && laterOpenedAfterClosure) {
    return {
      type: 'follow_on',
      rationale:
        'Both cases contain findings about the same account, and this one was opened after the other closed.',
    };
  }

  if (input.shared === 'account') {
    return {
      type: 'same_subject',
      rationale:
        'Both cases contain findings about the same account reference. This is a shared reference, not a conclusion that two people are one person.',
    };
  }

  if (input.shared === 'integration') {
    return {
      type: 'shared_integration',
      rationale:
        'Both cases contain findings about the same integration principal, so the activity reached CARAVAN through one client.',
    };
  }

  return {
    type: 'related_pattern',
    rationale: `Both cases contain the same signal type (${input.sharedSignals[0] ?? 'unrecorded'}) and share an organisation reference. A pattern is not proof; a person decides.`,
  };
}

/**
 * Candidate cases for one case, from shared structured references.
 *
 * Bounded: one query per reference kind, a time window, a limit, and a
 * requirement that the candidate shares something verifiable.
 */
export async function findCorrelationCandidates(
  db: Pick<AppDatabase, 'select'>,
  input: { caseId: string; now?: Date; limit?: number },
): Promise<CorrelationCandidate[]> {
  const now = input.now ?? new Date();
  const limit = Math.min(Math.max(input.limit ?? MAX_CANDIDATES_PER_CASE, 1), 50);
  const since = new Date(now.getTime() - CORRELATION_WINDOW_DAYS * 86_400_000);

  const [subject] = await db
    .select({
      id: securityCases.id,
      reference: securityCases.reference,
      openedAt: securityCases.openedAt,
      status: securityCases.status,
      closedAt: securityCases.closedAt,
    })
    .from(securityCases)
    .where(eq(securityCases.id, input.caseId))
    .limit(1);
  if (!subject) return [];

  const profile = await profileOf(db, input.caseId);
  if (
    profile.userIds.length === 0 &&
    profile.organisationIds.length === 0 &&
    profile.integrationIds.length === 0
  ) {
    // No verified reference means no candidate. Weak similarity is not a lead.
    return [];
  }

  const conditions = [];
  if (profile.userIds.length > 0) {
    conditions.push(inArray(riskFindings.subjectUserId, profile.userIds));
  }
  if (profile.organisationIds.length > 0) {
    conditions.push(inArray(riskFindings.subjectOrganisationId, profile.organisationIds));
  }
  if (profile.integrationIds.length > 0) {
    conditions.push(inArray(riskFindings.subjectIntegrationId, profile.integrationIds));
  }

  const rows = await db
    .select({
      caseId: riskFindings.caseId,
      subjectUserId: riskFindings.subjectUserId,
      subjectOrganisationId: riskFindings.subjectOrganisationId,
      subjectIntegrationId: riskFindings.subjectIntegrationId,
      signalType: riskFindings.signalType,
      reference: securityCases.reference,
      title: securityCases.title,
      status: securityCases.status,
      openedAt: securityCases.openedAt,
      closedAt: securityCases.closedAt,
    })
    .from(riskFindings)
    .innerJoin(securityCases, eq(securityCases.id, riskFindings.caseId))
    .where(
      and(
        or(...conditions),
        ne(riskFindings.caseId, input.caseId),
        gte(riskFindings.evaluatedAt, since),
      ),
    )
    .orderBy(desc(riskFindings.evaluatedAt))
    .limit(limit * 4);

  const candidates = new Map<string, CorrelationCandidate>();
  const byCase = new Map<
    string,
    {
      reference: string;
      title: string;
      status: string;
      openedAt: Date;
      closedAt: Date | null;
      sharedAccount: boolean;
      sharedOrganisation: boolean;
      sharedIntegration: boolean;
      signals: Set<string>;
    }
  >();

  for (const row of rows) {
    if (!row.caseId) continue;
    const entry = byCase.get(row.caseId) ?? {
      reference: row.reference,
      title: row.title,
      status: row.status,
      openedAt: row.openedAt,
      closedAt: row.closedAt,
      sharedAccount: false,
      sharedOrganisation: false,
      sharedIntegration: false,
      signals: new Set<string>(),
    };
    if (row.subjectUserId && profile.userIds.includes(row.subjectUserId)) {
      entry.sharedAccount = true;
    }
    if (row.subjectOrganisationId && profile.organisationIds.includes(row.subjectOrganisationId)) {
      entry.sharedOrganisation = true;
    }
    if (row.subjectIntegrationId && profile.integrationIds.includes(row.subjectIntegrationId)) {
      entry.sharedIntegration = true;
    }
    if (profile.signalTypes.includes(row.signalType)) entry.signals.add(row.signalType);
    byCase.set(row.caseId, entry);
  }

  for (const [caseId, entry] of byCase) {
    if (!entry.sharedAccount && !entry.sharedOrganisation && !entry.sharedIntegration) continue;

    const shared = entry.sharedAccount
      ? 'account'
      : entry.sharedIntegration
        ? 'integration'
        : 'organisation';

    const classification = classify({
      shared,
      sharedSignals: [...entry.signals],
      openedAt: subject.openedAt,
      otherOpenedAt: entry.openedAt,
      otherStatus: entry.status,
      otherClosedAt: entry.closedAt,
    });

    candidates.set(caseId, {
      caseId,
      reference: entry.reference,
      title: entry.title,
      status: entry.status,
      openedAt: entry.openedAt,
      type: classification.type,
      rationale: classification.rationale,
      shared,
    });
    if (candidates.size >= limit) break;
  }

  return [...candidates.values()];
}

/**
 * Stores suggestions for one case. Idempotent: the unique key on (pair, type)
 * means a second pass adds nothing, and a link that already exists in any state
 * is never re-suggested.
 */
async function suggestForCase(
  db: AppDatabase,
  input: {
    caseId: string;
    actorUserId: string | null;
    now: Date;
    dryRun?: boolean;
  },
): Promise<{ candidates: CorrelationCandidate[]; inserted: number }> {
  const now = input.now;
  const candidates = await findCorrelationCandidates(db, { caseId: input.caseId, now });
  if (input.dryRun) return { candidates, inserted: 0 };

  let inserted = 0;
  for (const candidate of candidates) {
    const claim = await verifyRelationshipClaim(db, {
      sourceCaseId: input.caseId,
      relatedCaseId: candidate.caseId,
      type: candidate.type,
    });
    // A rule that cannot support its own claim is a bug, not a suggestion.
    if (!claim.supported) continue;

    const pair = canonicalPair(input.caseId, candidate.caseId);
    const result = await db
      .insert(securityCaseRelationships)
      .values({
        sourceCaseId: pair.sourceCaseId,
        relatedCaseId: pair.relatedCaseId,
        type: candidate.type,
        status: 'suggested',
        rationale: candidate.rationale,
        evidence: claim.evidence,
        origin: 'correlation',
        // Null when a scheduled rule pass produced it: nobody suggested this,
        // so no person is named as having done so.
        suggestedByUserId: input.actorUserId,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: securityCaseRelationships.id });

    if (result.length === 0) continue;
    inserted += 1;

    await db.insert(securityCaseActivity).values({
      caseId: input.caseId,
      kind: 'relationship_linked',
      actorUserId: input.actorUserId,
      note: `Suggested link to ${candidate.reference}: ${candidate.rationale}`,
      metadata: {
        relationshipId: result[0]!.id,
        type: candidate.type,
        otherCaseId: candidate.caseId,
        suggested: true,
      },
      createdAt: now,
    });
  }

  return { candidates, inserted };
}

/**
 * Stores suggestions for one case on behalf of an operator. The permission check
 * is here, at the entry point a request can reach; the shared implementation
 * below does not repeat it.
 */
export async function suggestRelationshipsForCase(
  db: AppDatabase,
  input: { actor: Actor; caseId: string; now?: Date; dryRun?: boolean },
): Promise<{ candidates: CorrelationCandidate[]; inserted: number }> {
  assertSecurityManage(input.actor);
  return suggestForCase(db, {
    caseId: input.caseId,
    actorUserId: input.actor.userId,
    now: input.now ?? new Date(),
    dryRun: input.dryRun,
  });
}

/**
 * Runs correlation across cases that are still being worked, on behalf of the
 * maintenance runner. Bounded per pass: a fixed number of cases, each with its
 * own bounded query. Safe to run concurrently — the unique key decides which
 * suggestion lands.
 *
 * This is the only entry point with no actor, and it can only write inert
 * `suggested` rows that name nobody. Confirming one still requires a person.
 */
export async function runCorrelationPass(
  db: AppDatabase,
  input: { now?: Date; limit?: number; dryRun?: boolean } = {},
): Promise<CorrelationReport> {
  const now = input.now ?? new Date();
  const limit = Math.min(Math.max(input.limit ?? MAX_CASES_PER_PASS, 1), MAX_CASES_PER_PASS);

  const cases = await db
    .select({ id: securityCases.id, reference: securityCases.reference })
    .from(securityCases)
    .where(inArray(securityCases.status, ['open', 'triaged', 'investigating']))
    .orderBy(desc(securityCases.openedAt))
    .limit(limit);

  const report: CorrelationReport = {
    casesExamined: cases.length,
    candidates: 0,
    inserted: 0,
    dryRun: input.dryRun ?? false,
    details: [],
  };

  for (const row of cases) {
    const outcome = await suggestForCase(db, {
      caseId: row.id,
      actorUserId: null,
      now,
      dryRun: input.dryRun,
    });
    report.candidates += outcome.candidates.length;
    report.inserted += outcome.inserted;
    for (const candidate of outcome.candidates) {
      report.details.push({
        caseReference: row.reference,
        relatedReference: candidate.reference,
        type: candidate.type,
      });
    }
  }

  return report;
}

/** How many suggestions are waiting for a decision. */
export async function suggestedRelationshipCount(db: Pick<AppDatabase, 'select'>): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`count(*)` })
    .from(securityCaseRelationships)
    .where(eq(securityCaseRelationships.status, 'suggested'));
  return Number(row?.total ?? 0);
}
