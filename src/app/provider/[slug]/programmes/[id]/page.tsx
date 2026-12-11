import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { OpportunityForm } from '@/components/admin/opportunity-form';
import { EligibilityEditor } from '@/components/admin/eligibility-editor';
import { Badge } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import {
  PartnerGrantForm,
  RevokeGrantForm,
  SubmitProgrammeForm,
  WithdrawProgrammeForm,
} from '@/components/provider/forms';
import { ProviderNav, programmeStatusLabel } from '@/components/provider/provider-nav';
import {
  setProviderRequirementsAction,
  updateProviderProgrammeAction,
} from '@/app/actions/provider-actions';
import { canOrganisation } from '@/modules/identity/permissions';
import { listOpportunityFormOptions } from '@/modules/opportunities/admin-service';
import { listShareableOrganisations, listGrantsGiven } from '@/modules/provider/partners';
import {
  getProviderProgramme,
  listProviderSources,
  programmeActions,
} from '@/modules/provider/programmes';
import { loadProviderPage } from '@/modules/provider/page-access';

export const metadata: Metadata = { title: 'Programme' };
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ProviderProgrammePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug, id } = await params;
  const access = await loadProviderPage(slug);
  if (access.kind === 'unconfigured') return <ConfigurationNotice feature="Provider programmes" />;
  if (access.kind === 'anonymous') redirect(`/sign-in?next=/provider/${slug}/programmes/${id}`);
  if (access.kind === 'not_found') notFound();
  if (!UUID.test(id)) notFound();

  const detail = await getProviderProgramme(access.db, {
    actor: access.actor,
    organisationSlug: slug,
    opportunityId: id,
  });
  if (!detail) notFound();

  const query = await searchParams;
  const canManage = canOrganisation(access.context.role, 'provider.programmes.manage');
  const actions = programmeActions(detail.programme);
  const options = await listOpportunityFormOptions(access.db);
  const sources = await listProviderSources(access.db, access.context.provider.id);
  const grants = canManage
    ? await listGrantsGiven(access.db, {
        actor: access.actor,
        organisationId: access.context.organisation.id,
      })
    : [];
  const partners = canManage
    ? await listShareableOrganisations(access.db, {
        actor: access.actor,
        organisationId: access.context.organisation.id,
      })
    : [];

  const programmeGrants = grants.filter(
    (grant) => grant.scope === 'opportunity' && grant.targetTitle === detail.programme.title,
  );

  return (
    <div className="container-page max-w-5xl space-y-8 py-12">
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <Link href={`/provider/${slug}/programmes`} className="hover:text-gold-300">
            Programmes
          </Link>
          <span>/</span>
          <span>{detail.programme.title}</span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-display text-3xl text-cream">{detail.programme.title}</h1>
          <Badge>{programmeStatusLabel(detail.programme.publicationStatus)}</Badge>
        </div>
        <p className="max-w-2xl text-sm text-muted">
          Source verification: {detail.programme.verificationStatus.replace(/_/g, ' ')}.
          Applications received: {detail.applicationCount}.
        </p>
        <ProviderNav slug={slug} role={access.context.role} current="programmes" />
      </header>

      {query.created ? (
        <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.06] p-4 text-sm text-emerald-100">
          Draft created. Add eligibility, then submit it for platform review.
        </p>
      ) : null}

      {detail.blockers.length > 0 ? (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.06] p-4 text-sm text-amber-100">
          <p className="font-medium">Before this programme can go to platform review:</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-amber-200/80">
            {detail.blockers.map((blocker) => (
              <li key={blocker}>{blocker}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {canManage ? (
        <FormSection
          title="Lifecycle"
          description="Submitting sends the programme to platform staff. Withdrawing a published programme removes it from public view."
        >
          <div className="flex flex-wrap gap-6">
            {actions.includes('submit') ? (
              <SubmitProgrammeForm
                csrfToken={access.csrfToken}
                organisationSlug={slug}
                opportunityId={detail.programme.id}
                disabled={!access.context.verified || detail.blockers.length > 0}
                disabledReason={
                  !access.context.verified
                    ? 'The provider account must be verified before a programme can be submitted.'
                    : 'Resolve the points above before submitting.'
                }
              />
            ) : null}
            {actions.includes('withdraw') ? (
              <div className="max-w-sm">
                <WithdrawProgrammeForm
                  csrfToken={access.csrfToken}
                  organisationSlug={slug}
                  opportunityId={detail.programme.id}
                />
              </div>
            ) : null}
            {actions.length === 0 ? (
              <p className="text-sm text-muted">
                This programme is {programmeStatusLabel(detail.programme.publicationStatus)}.
                Platform staff control the next step.
              </p>
            ) : null}
          </div>
        </FormSection>
      ) : null}

      {canManage && detail.canEdit ? (
        <FormSection
          title="Programme details"
          description="Editing critical details on a published programme returns it to review."
        >
          <OpportunityForm
            csrfToken={access.csrfToken}
            providerMode
            organisationSlug={slug}
            actions={{
              create: updateProviderProgrammeAction,
              update: updateProviderProgrammeAction,
            }}
            initial={{
              id: detail.programme.id,
              slug: detail.programme.slug,
              title: detail.programme.title,
              summary: detail.programme.summary,
              description: detail.programme.description,
              fundingType: detail.programme.fundingType,
              fundingModel: detail.programme.fundingModel,
              categoryId: detail.programme.categoryId,
              providerId: detail.programme.providerId,
              sourceId: detail.programme.sourceId,
              currencyCode: detail.programme.currencyCode,
              amountMin: detail.programme.amountMin,
              amountMax: detail.programme.amountMax,
              amountFixed: detail.programme.amountFixed,
              amountIsEstimate: detail.programme.amountIsEstimate,
              fundingCertainty: detail.programme.fundingCertainty,
              equityPercent: detail.programme.equityPercent,
              loanInterestRatePercent: detail.programme.loanInterestRatePercent,
              loanRepaymentTerms: detail.programme.loanRepaymentTerms,
              disbursementSchedule: detail.programme.disbursementSchedule,
              programmeBudgetAmount: detail.programme.programmeBudgetAmount,
              programmeBudgetCurrencyCode: detail.programme.programmeBudgetCurrencyCode,
              awardsAvailable: detail.programme.awardsAvailable,
              fundingDurationMonths: detail.programme.fundingDurationMonths,
              geographicScope: detail.programme.geographicScope,
              countryCode: detail.programme.countryCode,
              regionCode: detail.programme.regionCode,
              applicantTypes: detail.programme.applicantTypes,
              eligibilitySummary: detail.programme.eligibilitySummary,
              opensAt: detail.programme.opensAt,
              closesAt: detail.programme.closesAt,
              deadlineTimezone: detail.programme.deadlineTimezone,
              officialUrl: detail.programme.officialUrl,
              dataConfidence: detail.programme.dataConfidence,
            }}
            options={{
              categories: options.categories,
              providers: [{ id: access.context.provider.id, name: access.context.provider.name }],
              sources: sources.map((source) => ({ id: source.id, name: source.name })),
              countries: options.countries,
              currencies: options.currencies,
            }}
          />
        </FormSection>
      ) : null}

      {canManage ? (
        <FormSection
          title="Eligibility requirements"
          description="Applicants use these to judge fit. They are part of what platform staff check before publication."
        >
          <EligibilityEditor
            csrfToken={access.csrfToken}
            opportunityId={detail.programme.id}
            initialRows={detail.requirements.map((row) => ({
              kind: row.kind,
              label: row.label,
              description: row.description ?? '',
              isMandatory: row.isMandatory,
              isExclusion: row.isExclusion,
              structured: row.structured ? JSON.stringify(row.structured) : '',
            }))}
            disabled={!detail.canEdit}
            action={setProviderRequirementsAction}
            hiddenFields={{ organisationSlug: slug }}
          />
        </FormSection>
      ) : null}

      {canManage ? (
        <FormSection
          title="Partner access"
          description="Share this programme read-only with another organisation, for example a delivery partner or a co-funder."
        >
          <div className="space-y-4">
            <PartnerGrantForm
              csrfToken={access.csrfToken}
              organisationId={access.context.organisation.id}
              organisationSlug={slug}
              scope="opportunity"
              targetId={detail.programme.id}
              partnerOptions={partners}
            />
            {programmeGrants.length > 0 ? (
              <ul className="divide-y divide-line text-sm">
                {programmeGrants.map((grant) => (
                  <li
                    key={grant.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-2"
                  >
                    <span>
                      {grant.granteeName} ·{' '}
                      {grant.revokedAt
                        ? 'revoked'
                        : grant.expiresAt
                          ? `expires ${grant.expiresAt.toISOString().slice(0, 10)}`
                          : 'no expiry'}
                    </span>
                    {grant.revokedAt ? null : (
                      <RevokeGrantForm
                        csrfToken={access.csrfToken}
                        organisationSlug={slug}
                        grantId={grant.id}
                      />
                    )}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </FormSection>
      ) : null}
    </div>
  );
}
