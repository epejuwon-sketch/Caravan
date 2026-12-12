import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { EligibilityEditor } from '@/components/admin/eligibility-editor';
import { OpportunityForm } from '@/components/admin/opportunity-form';
import { LifecycleActions, VerifySourceForm } from '@/components/admin/opportunity-lifecycle';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button-link';
import { FormSection } from '@/components/ui/field';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { canPlatform } from '@/modules/identity/permissions';
import {
  getStaffOpportunity,
  listOpportunityFormOptions,
} from '@/modules/opportunities/admin-service';
import {
  DATA_CONFIDENCE_LABELS,
  FUNDING_CERTAINTY_LABELS,
  PUBLICATION_STATUS_LABELS,
  VERIFICATION_STATUS_LABELS,
  fundingTypeLabel,
} from '@/modules/opportunities/labels';
import { getDb } from '@/server/db/client';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  return { title: `Opportunity ${id.slice(0, 8)}` };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatDateTime(value: Date | null): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(value);
}

export default async function AdminOpportunityPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Opportunity administration" />;
  }

  const { id } = await params;
  if (viewer.status === 'anonymous') {
    redirect(`/sign-in?next=/admin/opportunities/${id}`);
  }

  const { context } = viewer;
  if (!canPlatform(context.user.platformRole, 'platform.review.queue')) {
    return (
      <div className="container-page max-w-xl space-y-4 py-16">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-2xl text-cream">You do not have access</h1>
        <Link href="/account" className="text-sm text-gold-300 underline-offset-4 hover:underline">
          Back to your account
        </Link>
      </div>
    );
  }

  if (!UUID.test(id)) {
    notFound();
  }

  const db = getDb();
  const detail = await getStaffOpportunity(db, { actor: context.actor, opportunityId: id });
  if ('ok' in detail) {
    notFound();
  }

  const query = await searchParams;
  const csrfToken = await getCsrfToken();
  const options = await listOpportunityFormOptions(db);
  const { opportunity, requirements, revisions, blockers, actions } = detail;

  const canEdit = canPlatform(context.user.platformRole, 'platform.opportunities.update');
  const canVerify = canPlatform(context.user.platformRole, 'platform.opportunities.verify');
  const canReview = actions.some(
    (action) =>
      (action === 'approve' &&
        canPlatform(context.user.platformRole, 'platform.opportunities.approve')) ||
      (action === 'reject' && canPlatform(context.user.platformRole, 'platform.review.queue')) ||
      (action === 'submit' && canEdit) ||
      (action === 'withdraw' &&
        canPlatform(context.user.platformRole, 'platform.opportunities.moderate')),
  );

  return (
    <div className="container-page max-w-5xl space-y-8 py-12">
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <Link href="/admin/opportunities" className="hover:text-gold-300">
            Opportunity queue
          </Link>
          <span aria-hidden="true">/</span>
          <span>{opportunity.slug}</span>
        </div>
        <h1 className="font-display text-3xl text-cream">{opportunity.title}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={opportunity.publicationStatus === 'published' ? 'gold' : 'muted'}>
            {PUBLICATION_STATUS_LABELS[opportunity.publicationStatus]}
          </Badge>
          <Badge
            variant={
              opportunity.verificationStatus === 'verified'
                ? 'positive'
                : opportunity.verificationStatus === 'stale'
                  ? 'warning'
                  : 'muted'
            }
          >
            {VERIFICATION_STATUS_LABELS[opportunity.verificationStatus]}
          </Badge>
          <Badge>{fundingTypeLabel(opportunity.fundingType)}</Badge>
          <Badge>Confidence: {DATA_CONFIDENCE_LABELS[opportunity.dataConfidence]}</Badge>
        </div>
        {query.created === '1' ? (
          <p
            role="status"
            className="rounded-sm border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200"
          >
            Draft created. Add eligibility requirements, verify the source, then submit for review.
          </p>
        ) : null}
        {opportunity.publicationStatus === 'published' ? (
          <p className="text-sm text-muted">
            Live at{' '}
            <Link
              href={`/opportunities/${opportunity.slug}`}
              className="text-gold-300 underline-offset-4 hover:underline"
            >
              /opportunities/{opportunity.slug}
            </Link>
            . Published {formatDateTime(opportunity.publishedAt)} UTC.
          </p>
        ) : null}
      </header>

      <FormSection
        title="Publication blockers"
        description="These must be cleared before the record can be published. Missing information is never assumed."
      >
        {blockers.length === 0 ? (
          <p className="text-sm text-emerald-200">
            No blockers. The record can be approved for publication.
          </p>
        ) : (
          <ul className="space-y-1.5 text-sm text-amber-200">
            {blockers.map((blocker) => (
              <li key={blocker} className="flex gap-2">
                <span aria-hidden="true">•</span>
                <span>{blocker}</span>
              </li>
            ))}
          </ul>
        )}
      </FormSection>

      {canReview ? (
        <FormSection
          title="Review and lifecycle"
          description="Approval publishes the record. Rejection returns it to the author with your note."
        >
          <LifecycleActions
            csrfToken={csrfToken}
            opportunityId={opportunity.id}
            actions={actions.filter((action) => {
              if (action === 'approve') {
                return canPlatform(context.user.platformRole, 'platform.opportunities.approve');
              }
              if (action === 'reject') {
                return canPlatform(context.user.platformRole, 'platform.review.queue');
              }
              if (action === 'withdraw') {
                return canPlatform(context.user.platformRole, 'platform.opportunities.moderate');
              }
              return canEdit;
            })}
          />
        </FormSection>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <FormSection
          title="Provenance and verification"
          description="Verification is a human act. AI summaries never satisfy it."
        >
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-muted">Provider</dt>
              <dd className="text-cream">{opportunity.providerName ?? 'Not recorded'}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted">Source</dt>
              <dd className="text-cream">
                {opportunity.sourceName ?? 'Not recorded'}
                {opportunity.sourceUrl ? (
                  <>
                    {' '}
                    ·{' '}
                    <a
                      href={opportunity.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-gold-300 underline-offset-4 hover:underline"
                    >
                      source page
                    </a>
                  </>
                ) : null}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted">Last verified</dt>
              <dd className="text-cream">{formatDateTime(opportunity.lastVerifiedAt)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted">Deadline</dt>
              <dd className="text-cream">
                {formatDateTime(opportunity.closesAt)}
                {opportunity.deadlineTimezone ? ` (${opportunity.deadlineTimezone})` : ''}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted">Amount certainty</dt>
              <dd className="text-cream">
                {FUNDING_CERTAINTY_LABELS[opportunity.fundingCertainty]}
              </dd>
            </div>
          </dl>
          {opportunity.verificationNotes ? (
            <p className="mt-4 rounded-sm border border-line bg-ink-950/40 p-3 text-xs text-muted">
              {opportunity.verificationNotes}
            </p>
          ) : null}
          {opportunity.aiSummary ? (
            <p className="mt-4 rounded-sm border border-amber-700/50 bg-amber-500/5 p-3 text-xs text-amber-200">
              An AI-generated summary is stored for this record. It is not a source of truth and
              does not affect verification or publication.
            </p>
          ) : null}
          {canVerify ? (
            <div className="mt-5">
              <VerifySourceForm csrfToken={csrfToken} opportunityId={opportunity.id} />
            </div>
          ) : null}
        </FormSection>

        <FormSection
          title="History"
          description={`${revisions.length} recorded change(s), oldest first.`}
        >
          {revisions.length === 0 ? (
            <p className="text-sm text-muted">No history recorded yet.</p>
          ) : (
            <ol className="space-y-3 text-sm">
              {revisions.map((revision) => (
                <li key={revision.id} className="rounded-sm border border-line p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-cream">
                      {revision.action.replaceAll('_', ' ')}
                      {revision.fromStatus || revision.toStatus
                        ? ` · ${revision.fromStatus ?? '—'} → ${revision.toStatus ?? '—'}`
                        : ''}
                    </p>
                    <p className="text-xs text-muted">{formatDateTime(revision.createdAt)}</p>
                  </div>
                  <p className="text-xs text-muted">
                    {revision.actorName ?? (revision.actorType === 'system' ? 'System' : 'Unknown')}
                    {revision.changedFields.length > 0
                      ? ` · ${revision.changedFields.join(', ')}`
                      : ''}
                  </p>
                  {revision.note ? (
                    <p className="mt-1 text-xs text-muted-strong">{revision.note}</p>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </FormSection>
      </div>

      <FormSection
        title="Eligibility requirements"
        description="Structured rules with a plain-language explanation. Exclusions disqualify matching applicants."
      >
        <EligibilityEditor
          csrfToken={csrfToken}
          opportunityId={opportunity.id}
          disabled={!canEdit}
          initialRows={requirements.map((requirement) => ({
            kind: requirement.kind,
            label: requirement.label,
            description: requirement.description ?? '',
            isMandatory: requirement.isMandatory,
            isExclusion: requirement.isExclusion,
            structured: requirement.structured ? JSON.stringify(requirement.structured) : '',
          }))}
        />
      </FormSection>

      {canEdit ? (
        <FormSection
          title="Record details"
          description="Changing a critical source detail on a published record returns it to review."
        >
          <OpportunityForm
            csrfToken={csrfToken}
            options={{
              categories: options.categories,
              providers: options.providers,
              sources: options.sources,
              countries: options.countries,
              currencies: options.currencies,
            }}
            initial={{
              id: opportunity.id,
              slug: opportunity.slug,
              title: opportunity.title,
              summary: opportunity.summary,
              description: opportunity.description,
              fundingType: opportunity.fundingType,
              fundingModel: opportunity.fundingModel,
              categoryId: opportunity.categoryId,
              providerId: opportunity.providerId,
              sourceId: opportunity.sourceId,
              currencyCode: opportunity.currencyCode,
              amountMin: opportunity.amountMin,
              amountMax: opportunity.amountMax,
              amountFixed: opportunity.amountFixed,
              amountIsEstimate: opportunity.amountIsEstimate,
              fundingCertainty: opportunity.fundingCertainty,
              equityPercent: opportunity.equityPercent,
              loanInterestRatePercent: opportunity.loanInterestRatePercent,
              loanRepaymentTerms: opportunity.loanRepaymentTerms,
              disbursementSchedule: opportunity.disbursementSchedule,
              programmeBudgetAmount: opportunity.programmeBudgetAmount,
              programmeBudgetCurrencyCode: opportunity.programmeBudgetCurrencyCode,
              awardsAvailable: opportunity.awardsAvailable,
              fundingDurationMonths: opportunity.fundingDurationMonths,
              geographicScope: opportunity.geographicScope,
              countryCode: opportunity.countryCode,
              regionCode: opportunity.regionCode,
              applicantTypes: opportunity.applicantTypes,
              eligibilitySummary: opportunity.eligibilitySummary,
              opensAt: opportunity.opensAt,
              closesAt: opportunity.closesAt,
              deadlineTimezone: opportunity.deadlineTimezone,
              officialUrl: opportunity.officialUrl,
              dataConfidence: opportunity.dataConfidence,
            }}
          />
        </FormSection>
      ) : null}

      <div className="flex flex-wrap gap-3">
        <ButtonLink href="/admin/opportunities" variant="secondary">
          Back to the queue
        </ButtonLink>
        <ButtonLink href="/admin/taxonomy" variant="quiet">
          Manage taxonomy
        </ButtonLink>
      </div>
    </div>
  );
}
