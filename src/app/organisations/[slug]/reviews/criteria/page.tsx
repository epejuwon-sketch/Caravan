import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { FormSection } from '@/components/ui/field';
import { OrganisationNav } from '@/components/reviews/org-nav';
import { ArchiveCriterionForm, CriterionForm } from '@/components/reviews/forms';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { canOrganisation } from '@/modules/identity/permissions';
import { getOrganisationForActor } from '@/modules/organisations/service';
import { listCriteria } from '@/modules/reviews/service';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Review criteria' };
export const dynamic = 'force-dynamic';

export default async function ReviewCriteriaPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Review criteria" />;
  }
  if (viewer.status === 'anonymous') {
    const { slug } = await params;
    redirect(`/sign-in?next=/organisations/${slug}/reviews/criteria`);
  }

  const { slug } = await params;
  const db = getDb();
  const organisation = await getOrganisationForActor(db, viewer.context.actor, slug);
  if (!organisation) notFound();

  const criteria = await listCriteria(db, {
    actor: viewer.context.actor,
    organisationId: organisation.id,
  });
  const csrfToken = await getCsrfToken();
  const canManage = canOrganisation(organisation.role, 'org.reviews.manage');

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Organisation</p>
        <h1 className="font-display text-3xl text-cream">Review criteria</h1>
        <p className="max-w-2xl text-sm text-muted">
          The organisation’s own criteria for deciding whether an application is ready to send. They
          are separate from the funding provider’s eligibility rules, which CARAVAN never edits.
        </p>
        <OrganisationNav slug={organisation.slug} role={organisation.role} current="reviews" />
      </header>

      {!canManage ? (
        <p className="rounded-sm border border-line bg-ink-900/60 p-4 text-sm text-muted">
          Your role can read the criteria but not change them.
        </p>
      ) : null}

      <FormSection
        title="Configured criteria"
        description={`${criteria.length} active criterion(s). Archived criteria keep their past assessments.`}
      >
        {criteria.length === 0 ? (
          <p className="text-sm text-muted">
            No criteria yet. Without criteria a reviewer has nothing to assess and a review cannot
            be completed.
          </p>
        ) : (
          <ul className="space-y-6">
            {criteria.map((criterion) => (
              <li key={criterion.id} className="rounded-sm border border-line p-4">
                <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm text-cream">
                    {criterion.title}
                    <span className="ml-2 text-xs text-muted">
                      weight {criterion.weight} · {criterion.isRequired ? 'required' : 'optional'}
                    </span>
                  </p>
                </div>
                {canManage ? (
                  <div className="space-y-3">
                    <CriterionForm
                      csrfToken={csrfToken}
                      slug={organisation.slug}
                      organisationId={organisation.id}
                      criterion={criterion}
                    />
                    <ArchiveCriterionForm
                      csrfToken={csrfToken}
                      slug={organisation.slug}
                      organisationId={organisation.id}
                      criterionId={criterion.id}
                    />
                  </div>
                ) : (
                  <p className="text-xs text-muted">{criterion.description ?? 'No description.'}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </FormSection>

      {canManage ? (
        <FormSection title="Add a criterion" description="Weights are relative importance, 1–5.">
          <CriterionForm
            csrfToken={csrfToken}
            slug={organisation.slug}
            organisationId={organisation.id}
          />
        </FormSection>
      ) : null}
    </div>
  );
}
