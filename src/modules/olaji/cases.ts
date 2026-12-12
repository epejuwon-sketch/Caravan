import { randomInt } from 'node:crypto';
import { count, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { recordAuditEvent } from '@/modules/audit/audit';
import { riskFindings, securityCaseActivity, securityCases } from '@/server/db/schema';
import type { RiskLevel, SecurityCaseStatus } from '@/server/db/schema/enums';
import type { AppDatabase } from '@/server/db/types';
import type { Actor } from '@/modules/identity/permissions';
import { assertSecurityManage } from './access';
import { startSlaClock } from './sla/clock';
import { linkAlertsToCase } from './alert-workflow';

/**
 * Opening an investigation case.
 *
 * A case gathers findings that belong to one enquiry so they can be worked
 * together. Opening one changes nothing about the subject's access: it records
 * that a person is looking. The rest of the workflow — assignment, triage,
 * severity, notes, resolution, closure and reopening — lives in
 * `case-workflow.ts`, which owns every state transition and its record.
 */

export const caseInputSchema = z.object({
  title: z.string().trim().min(3).max(200),
  summary: z.string().trim().max(4000).optional(),
  findingIds: z.array(z.string().uuid()).max(50).default([]),
});

export type OpenCaseResult =
  | { ok: true; id: string; reference: string }
  | {
      ok: false;
      code: 'invalid' | 'conflict';
      message: string;
      fieldErrors?: Record<string, string[]>;
    };

const MAX_REFERENCE_ATTEMPTS = 5;

/**
 * References are `OLAJI-` plus six digits. A random value with retry on the
 * unique index is enough for a queue staff open by hand, and avoids a sequence
 * migration for a counter nobody reads.
 */
function candidateReference(): string {
  return `OLAJI-${String(randomInt(0, 1_000_000)).padStart(6, '0')}`;
}

export async function openCase(
  db: AppDatabase,
  input: {
    actor: Actor;
    title: string;
    summary?: string;
    findingIds?: string[];
    now?: Date;
  },
): Promise<OpenCaseResult> {
  assertSecurityManage(input.actor);

  const parsed = caseInputSchema.safeParse({
    title: input.title,
    summary: input.summary || undefined,
    findingIds: input.findingIds ?? [],
  });

  if (!parsed.success) {
    return {
      ok: false,
      code: 'invalid',
      message: 'Check the case details.',
      fieldErrors: parsed.error.flatten().fieldErrors as Record<string, string[]>,
    };
  }

  const now = input.now ?? new Date();
  const findingIds = parsed.data.findingIds;
  let severity: RiskLevel = 'informational';

  if (findingIds.length > 0) {
    const found = await db
      .select({ id: riskFindings.id, level: riskFindings.level })
      .from(riskFindings)
      .where(inArray(riskFindings.id, findingIds));
    if (found.length !== findingIds.length) {
      return {
        ok: false,
        code: 'invalid',
        message: 'One or more of those findings no longer exists.',
      };
    }
    severity = highestLevel(found.map((row) => row.level));
  }

  for (let attempt = 0; attempt < MAX_REFERENCE_ATTEMPTS; attempt += 1) {
    const reference = candidateReference();

    const result = await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(securityCases)
        .values({
          reference,
          title: parsed.data.title,
          summary: parsed.data.summary ?? null,
          status: 'open',
          severity,
          openedByUserId: input.actor.userId,
          openedAt: now,
        })
        .onConflictDoNothing({ target: securityCases.reference })
        .returning({ id: securityCases.id });

      if (inserted.length === 0) return null;
      const caseId = inserted[0]!.id;

      if (findingIds.length > 0) {
        await tx
          .update(riskFindings)
          .set({ caseId, updatedAt: now })
          .where(inArray(riskFindings.id, findingIds));

        await linkAlertsToCase(tx, {
          findingIds,
          caseId,
          caseReference: reference,
          actorUserId: input.actor.userId,
          now,
        });
      }

      await tx.insert(securityCaseActivity).values({
        caseId,
        kind: 'opened',
        actorUserId: input.actor.userId,
        note: parsed.data.summary ?? null,
        metadata: { findings: findingIds.length, severity },
      });

      // The SLA clock starts from the case's own `opened_at`, inside the same
      // transaction: a case that exists without a clock would be a deadline
      // nobody could see.
      await startSlaClock(tx, {
        caseId,
        severity,
        openedAt: now,
        now,
      });

      await recordAuditEvent(tx, {
        actorType: 'user',
        actorUserId: input.actor.userId,
        action: 'security.case.opened',
        entityType: 'security_case',
        entityId: caseId,
        metadata: { reference, findings: findingIds.length },
      });

      return caseId;
    });

    if (result) return { ok: true, id: result, reference };
  }

  return {
    ok: false,
    code: 'conflict',
    message: 'Could not allocate a case reference. Try again.',
  };
}

const LEVEL_ORDER: Record<RiskLevel, number> = {
  informational: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

/**
 * A case inherits the highest level among its findings, so the queue can be
 * sorted by what is actually inside it. A case opened without findings is
 * informational until one is added.
 */
function highestLevel(levels: readonly RiskLevel[]): RiskLevel {
  return levels.reduce<RiskLevel>(
    (worst, level) => (LEVEL_ORDER[level] > LEVEL_ORDER[worst] ? level : worst),
    'informational',
  );
}

export type CaseSummary = {
  id: string;
  reference: string;
  title: string;
  status: SecurityCaseStatus;
  severity: RiskLevel;
  openedAt: Date;
  findingCount: number;
};

export async function listCases(
  db: AppDatabase,
  options: { limit?: number } = {},
): Promise<CaseSummary[]> {
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100);

  return db
    .select({
      id: securityCases.id,
      reference: securityCases.reference,
      title: securityCases.title,
      status: securityCases.status,
      severity: securityCases.severity,
      openedAt: securityCases.openedAt,
      findingCount: db.$count(riskFindings, eq(riskFindings.caseId, securityCases.id)),
    })
    .from(securityCases)
    .orderBy(desc(securityCases.openedAt))
    .limit(limit);
}

export async function caseStatusCounts(
  db: AppDatabase,
): Promise<Record<SecurityCaseStatus, number>> {
  const rows = await db
    .select({ status: securityCases.status, total: count() })
    .from(securityCases)
    .groupBy(securityCases.status);

  const counts: Record<SecurityCaseStatus, number> = {
    open: 0,
    triaged: 0,
    investigating: 0,
    resolved: 0,
    closed: 0,
  };
  for (const row of rows) counts[row.status] = Number(row.total);
  return counts;
}
