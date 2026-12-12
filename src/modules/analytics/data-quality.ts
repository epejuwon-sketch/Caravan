/**
 * Data quality findings.
 *
 * Each rule is a read-only query over records CARAVAN already holds. Findings are
 * not auto-repaired: a missing deadline or a stale verification is a decision for
 * a human, and a background job that guessed one would put invented facts on a
 * public page. The report therefore returns counts, a handful of examples and a
 * link to the screen where the record can be fixed.
 *
 * Rules run over published records, because a defect there is visible to the
 * public. Ingestion rules run over the pending review queue.
 */
import { and, eq, sql } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  eligibilityRequirements,
  ingestionCandidates,
  opportunities,
  opportunitySources,
} from '@/server/db/schema';
import { publicVisibilityConditions } from '@/modules/opportunities/repository';
import { rawRows } from './sql-rows';

export type DataQualitySeverity = 'high' | 'medium' | 'low';

export type DataQualitySample = { id: string; slug: string; title: string };

export type DataQualityIssue = {
  key: string;
  title: string;
  description: string;
  severity: DataQualitySeverity;
  count: number;
  samples: DataQualitySample[];
  /** Where a reviewer can act on the finding. */
  href: string;
};

export type DataQualityReport = {
  checkedAt: Date;
  publishedRecords: number;
  issues: DataQualityIssue[];
  totalFindings: number;
};

type Rule = {
  key: string;
  title: string;
  description: string;
  severity: DataQualitySeverity;
  href: string;
  where: ReturnType<typeof sql>;
};

const STALE_VERIFICATION_DAYS = 180;

export async function loadDataQuality(
  db: AppDatabase,
  input: { now?: Date; sampleSize?: number } = {},
): Promise<DataQualityReport> {
  const now = input.now ?? new Date();
  const sampleSize = input.sampleSize ?? 5;
  const staleBefore = new Date(now.getTime() - STALE_VERIFICATION_DAYS * 86_400_000);
  const visible = and(...publicVisibilityConditions);

  const rules: Rule[] = [
    {
      key: 'missing_deadline',
      title: 'Published without a closing date',
      description:
        'The catalogue shows a deadline for every record. A published record without one cannot be planned against.',
      severity: 'high',
      href: '/admin/opportunities',
      where: sql`${opportunities.closesAt} is null`,
    },
    {
      key: 'expired_still_published',
      title: 'Closing date has passed but the record is still published',
      description:
        'An expired programme should be marked expired or withdrawn. Leaving it published sends applicants to a closed call.',
      severity: 'high',
      href: '/admin/opportunities',
      where: sql`${opportunities.closesAt} is not null and ${opportunities.closesAt} < ${now}`,
    },
    {
      key: 'missing_source',
      title: 'Published without a provenance source',
      description:
        'Every record must trace to a source so its verification can be audited. Without one, the claim cannot be re-checked.',
      severity: 'high',
      href: '/admin/sources',
      where: sql`${opportunities.sourceId} is null`,
    },
    {
      key: 'inactive_source',
      title: 'Published from an inactive source',
      description:
        'The source was deactivated, so the record can no longer be re-verified through it.',
      severity: 'high',
      href: '/admin/sources',
      where: sql`exists (
        select 1 from ${opportunitySources} s
        where s.id = ${opportunities.sourceId} and s.is_active = false
      )`,
    },
    {
      key: 'unverified_source',
      title: 'Published from an unverified source',
      description:
        'The source itself has not been confirmed as the provider’s own channel. The record should be re-checked.',
      severity: 'high',
      href: '/admin/sources',
      where: sql`exists (
        select 1 from ${opportunitySources} s
        where s.id = ${opportunities.sourceId} and s.verification_status <> 'verified'
      )`,
    },
    {
      key: 'stale_verification',
      title: 'Verification is older than 180 days',
      description:
        'Funding terms change. A record that has not been re-checked in six months may describe a programme that no longer exists.',
      severity: 'medium',
      href: '/admin/opportunities',
      where: sql`${opportunities.lastVerifiedAt} is null or ${opportunities.lastVerifiedAt} < ${staleBefore}`,
    },
    {
      key: 'missing_eligibility',
      title: 'Published without eligibility detail',
      description:
        'Neither an eligibility summary nor structured requirements exist, so an applicant cannot judge whether they qualify.',
      severity: 'medium',
      href: '/admin/opportunities',
      where: sql`${opportunities.eligibilitySummary} is null
        and not exists (
          select 1 from ${eligibilityRequirements} r where r.opportunity_id = ${opportunities.id}
        )`,
    },
    {
      key: 'missing_amount',
      title: 'Published without any funding amount',
      description:
        'No fixed amount, range or budget is recorded. If the provider states none, say so in the summary rather than leaving it blank.',
      severity: 'medium',
      href: '/admin/opportunities',
      where: sql`coalesce(${opportunities.amountFixed}, ${opportunities.amountMax}, ${opportunities.amountMin}) is null
        and ${opportunities.programmeBudgetAmount} is null`,
    },
    {
      key: 'inconsistent_amount',
      title: 'Amount fields contradict each other',
      description:
        'A fixed amount is set alongside a range, the minimum exceeds the maximum, or an amount has no currency.',
      severity: 'high',
      href: '/admin/opportunities',
      where: sql`(
          (${opportunities.amountFixed} is not null and (${opportunities.amountMin} is not null or ${opportunities.amountMax} is not null))
          or (${opportunities.amountMin} is not null and ${opportunities.amountMax} is not null and ${opportunities.amountMin} > ${opportunities.amountMax})
          or (coalesce(${opportunities.amountFixed}, ${opportunities.amountMin}, ${opportunities.amountMax}) is not null and ${opportunities.currencyCode} is null)
        )`,
    },
  ];

  const issueResults = await Promise.all(
    rules.map(async (rule) => {
      const [countRow] = await db
        .select({ total: sql<number>`count(*)::int` })
        .from(opportunities)
        .where(and(visible, rule.where));

      const samples = await db
        .select({ id: opportunities.id, slug: opportunities.slug, title: opportunities.title })
        .from(opportunities)
        .where(and(visible, rule.where))
        .orderBy(opportunities.updatedAt)
        .limit(sampleSize);

      return {
        key: rule.key,
        title: rule.title,
        description: rule.description,
        severity: rule.severity,
        href: rule.href,
        count: Number(countRow?.total ?? 0),
        samples,
      } satisfies DataQualityIssue;
    }),
  );

  const [publishedRow] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(opportunities)
    .where(visible);

  const [duplicateRow] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(ingestionCandidates)
    .where(
      and(
        eq(ingestionCandidates.status, 'pending_review'),
        sql`${ingestionCandidates.duplicateOfOpportunityId} is not null`,
      ),
    );

  const duplicateSamples = await rawRows<{ id: string; slug: string; title: string }>(
    db,
    sql`select ${ingestionCandidates.id} as id, coalesce(o.slug, '') as slug, ${ingestionCandidates.title} as title
        from ${ingestionCandidates}
        left join ${opportunities} o on o.id = ${ingestionCandidates.duplicateOfOpportunityId}
        where ${ingestionCandidates.status} = 'pending_review'
          and ${ingestionCandidates.duplicateOfOpportunityId} is not null
        order by ${ingestionCandidates.createdAt}
        limit ${sampleSize}`,
  );

  const issues: DataQualityIssue[] = [
    ...issueResults.filter((issue) => issue.count > 0),
    ...(Number(duplicateRow?.total ?? 0) > 0
      ? [
          {
            key: 'duplicate_leads_pending',
            title: 'Pending leads already matched to an opportunity',
            description:
              'Ingestion flagged these leads as duplicates of a record that already exists. They should be rejected or merged, not promoted twice.',
            severity: 'low' as const,
            href: '/admin/ingestion',
            count: Number(duplicateRow?.total ?? 0),
            samples: duplicateSamples,
          },
        ]
      : []),
  ].sort((a, b) => {
    const rank: Record<DataQualitySeverity, number> = { high: 0, medium: 1, low: 2 };
    return rank[a.severity] - rank[b.severity] || b.count - a.count;
  });

  return {
    checkedAt: now,
    publishedRecords: Number(publishedRow?.total ?? 0),
    issues,
    totalFindings: issues.reduce((sum, issue) => sum + issue.count, 0),
  };
}
