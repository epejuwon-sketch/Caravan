import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { Badge } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import {
  PartnerGrantForm,
  ProviderDecisionForm,
  ProviderDraftForm,
  ProviderInformationRequestForm,
  ProviderMessageForm,
  ProviderNoteForm,
  ProviderReviewerForm,
  ReleaseDecisionForm,
  RevokeGrantForm,
  RemoveProviderReviewerForm,
} from '@/components/provider/forms';
import { ProviderNav } from '@/components/provider/provider-nav';
import { canOrganisation } from '@/modules/identity/permissions';
import { listProviderReviewerCandidates } from '@/modules/provider/access';
import {
  PROVIDER_DECISION_DESCRIPTIONS,
  PROVIDER_DECISION_LABELS,
  loadProviderApplication,
} from '@/modules/provider/applications';
import { listGrantsGiven, listShareableOrganisations } from '@/modules/provider/partners';
import { loadProviderPage } from '@/modules/provider/page-access';
import { APPLICATION_STATUS_LABELS } from '@/modules/workspace/status';

export const metadata: Metadata = { title: 'Application' };
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function stamp(value: Date): string {
  return value.toISOString().replace('T', ' ').slice(0, 16);
}

export default async function ProviderApplicationPage({
  params,
}: {
  params: Promise<{ slug: string; id: string }>;
}) {
  const { slug, id } = await params;
  const access = await loadProviderPage(slug, 'provider.applications.read');
  if (access.kind === 'unconfigured')
    return <ConfigurationNotice feature="Provider applications" />;
  if (access.kind === 'anonymous') redirect(`/sign-in?next=/provider/${slug}/applications/${id}`);
  if (access.kind === 'not_found') notFound();
  if (!UUID.test(id)) notFound();

  const detail = await loadProviderApplication(access.db, {
    actor: access.actor,
    applicationId: id,
  });
  if (!detail) notFound();

  const { access: applicationAccess } = detail;
  const canManage = canOrganisation(access.context.role, 'provider.decisions.record');
  const candidates = applicationAccess.canDecide
    ? await listProviderReviewerCandidates(access.db, access.context.organisation.id)
    : [];
  const sharedMessages = detail.messages.filter((message) => message.visibility === 'shared');
  const internalNotes = detail.messages.filter((message) => message.visibility === 'internal');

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
  const applicationGrants = grants.filter(
    (grant) => grant.scope === 'application' && grant.targetTitle.includes(id.slice(0, 8)),
  );

  return (
    <div className="container-page max-w-5xl space-y-8 py-12">
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <Link href={`/provider/${slug}/applications`} className="hover:text-gold-300">
            Applications
          </Link>
          <span>/</span>
          <span>{detail.applicant.displayName}</span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-display text-3xl text-cream">{detail.applicant.displayName}</h1>
          <Badge>
            {APPLICATION_STATUS_LABELS[
              applicationAccess.application.status as keyof typeof APPLICATION_STATUS_LABELS
            ] ?? applicationAccess.application.status}
          </Badge>
        </div>
        <p className="max-w-2xl text-sm text-muted">
          {applicationAccess.opportunity.title}
          {applicationAccess.application.submittedAt
            ? ` · submitted ${applicationAccess.application.submittedAt.toISOString().slice(0, 10)}`
            : ' · not submitted yet'}
        </p>
        <ProviderNav slug={slug} role={access.context.role} current="applications" />
      </header>

      {!applicationAccess.canReview ? (
        <p className="rounded-xl border border-line bg-white/[0.02] p-4 text-sm text-muted">
          You can see this application but not its internal notes. Reviewing needs the provider
          reviewer role.
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <FormSection title="Applicant" description="What the applicant recorded on their profile.">
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Applicant type</dt>
              <dd className="text-cream">{detail.applicant.applicantType ?? 'Not stated'}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Country</dt>
              <dd className="text-cream">{detail.applicant.countryCode ?? 'Not stated'}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Registration</dt>
              <dd className="text-cream">{detail.applicant.registrationStatus ?? 'Not stated'}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Sectors</dt>
              <dd className="text-cream">{detail.applicant.sectors?.join(', ') ?? 'Not stated'}</dd>
            </div>
          </dl>
        </FormSection>

        <FormSection
          title="Documents"
          description="Files the applicant attached. Only documents on this application are visible."
        >
          {detail.documents.length === 0 ? (
            <p className="text-sm text-muted">No document has been attached.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {detail.documents.map((document) => (
                <li key={document.id} className="flex items-center justify-between gap-3">
                  <span className="text-cream">{document.fileName}</span>
                  <span className="text-xs text-muted">{document.category.replace(/_/g, ' ')}</span>
                </li>
              ))}
            </ul>
          )}
        </FormSection>
      </div>

      <FormSection
        title="Provider decisions"
        description="A decision is internal until you release it. Releasing shows the applicant the decision and its explanation."
      >
        {detail.decisions.length === 0 ? (
          <p className="text-sm text-muted">No decision recorded yet.</p>
        ) : (
          <ul className="space-y-3 text-sm">
            {detail.decisions.map((decision) => (
              <li key={decision.id} className="rounded-sm border border-line p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-cream">{PROVIDER_DECISION_LABELS[decision.decision]}</span>
                  <span className="text-xs text-muted">
                    {decision.releasedAt
                      ? `released ${stamp(decision.releasedAt)}`
                      : 'not released to applicant'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-muted">
                  {stamp(decision.createdAt)}
                  {decision.decidedByName ? ` · ${decision.decidedByName}` : ''}
                </p>
                {decision.explanation ? (
                  <p className="mt-2 text-muted">{decision.explanation}</p>
                ) : null}
                {canManage && !decision.releasedAt ? (
                  <div className="mt-3">
                    <ReleaseDecisionForm
                      csrfToken={access.csrfToken}
                      slug={slug}
                      applicationId={id}
                      decisionId={decision.id}
                    />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-muted">{PROVIDER_DECISION_DESCRIPTIONS.under_review}</p>
      </FormSection>

      {applicationAccess.canDecide ? (
        <FormSection
          title="Record a decision"
          description="This records the provider’s decision. It does not change CARAVAN’s internal review or publish anything."
        >
          <ProviderDecisionForm
            csrfToken={access.csrfToken}
            slug={slug}
            applicationId={id}
            canDecide={applicationAccess.canDecide}
          />
        </FormSection>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <FormSection
          title="Conversation with the applicant"
          description="Messages here are visible to the applicant inside CARAVAN."
        >
          {sharedMessages.length === 0 ? (
            <p className="text-sm text-muted">No message yet.</p>
          ) : (
            <ul className="space-y-3 text-sm">
              {sharedMessages.map((message) => (
                <li key={message.id} className="rounded-sm border border-line p-3">
                  <p className="text-xs text-muted">
                    {message.authorIsProvider ? 'Provider' : 'Applicant'}
                    {message.authorName ? ` · ${message.authorName}` : ''} ·{' '}
                    {message.kind === 'info_request'
                      ? 'information request'
                      : message.kind === 'response'
                        ? 'reply'
                        : 'message'}{' '}
                    · {stamp(message.createdAt)}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-cream">{message.body}</p>
                </li>
              ))}
            </ul>
          )}
          {applicationAccess.canMessage ? (
            <div className="mt-4 space-y-6">
              <ProviderMessageForm csrfToken={access.csrfToken} slug={slug} applicationId={id} />
              <ProviderInformationRequestForm
                csrfToken={access.csrfToken}
                slug={slug}
                applicationId={id}
              />
            </div>
          ) : (
            <p className="mt-3 text-xs text-muted">
              Messaging needs the provider reviewer role or higher.
            </p>
          )}
        </FormSection>

        <div className="space-y-6">
          {applicationAccess.canReview ? (
            <FormSection
              title="Internal notes"
              description="Only provider members who may review can read these. The applicant never sees them."
            >
              {internalNotes.length === 0 ? (
                <p className="text-sm text-muted">No internal note yet.</p>
              ) : (
                <ul className="space-y-3 text-sm">
                  {internalNotes.map((note) => (
                    <li key={note.id} className="rounded-sm border border-line p-3">
                      <p className="text-xs text-muted">
                        {note.authorName ?? 'Member'} · {stamp(note.createdAt)}
                      </p>
                      <p className="mt-1 whitespace-pre-wrap text-cream">{note.body}</p>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-4">
                <ProviderNoteForm csrfToken={access.csrfToken} slug={slug} applicationId={id} />
              </div>
            </FormSection>
          ) : null}

          {applicationAccess.canDecide ? (
            <FormSection
              title="Reviewers"
              description="Assigned members can read and comment on this application."
            >
              {detail.reviewers.length === 0 ? (
                <p className="text-sm text-muted">Nobody is assigned yet.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {detail.reviewers.map((reviewer) => (
                    <li key={reviewer.userId} className="flex items-center justify-between gap-3">
                      <span className="text-cream">
                        {reviewer.displayName}{' '}
                        <span className="text-xs text-muted">({reviewer.role})</span>
                      </span>
                      <RemoveProviderReviewerForm
                        csrfToken={access.csrfToken}
                        slug={slug}
                        applicationId={id}
                        reviewerUserId={reviewer.userId}
                      />
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-4">
                <ProviderReviewerForm
                  csrfToken={access.csrfToken}
                  slug={slug}
                  applicationId={id}
                  candidates={candidates}
                />
              </div>
            </FormSection>
          ) : null}

          {applicationAccess.canReview ? (
            <FormSection
              title="AURIELA"
              description="AURIELA reads this record and drafts text for you. It cannot record a decision or send anything, and it never sees internal notes if you may not."
            >
              <div className="space-y-6">
                <ProviderDraftForm csrfToken={access.csrfToken} applicationId={id} kind="summary" />
                <ProviderDraftForm csrfToken={access.csrfToken} applicationId={id} kind="message" />
              </div>
            </FormSection>
          ) : null}
        </div>
      </div>

      {canManage ? (
        <FormSection
          title="Partner access"
          description="Share this one application read-only with another organisation. They see the applicant, the status and the documents, nothing else."
        >
          <PartnerGrantForm
            csrfToken={access.csrfToken}
            organisationId={access.context.organisation.id}
            organisationSlug={slug}
            scope="application"
            targetId={id}
            partnerOptions={partners}
          />
          {applicationGrants.length > 0 ? (
            <ul className="mt-4 divide-y divide-line text-sm">
              {applicationGrants.map((grant) => (
                <li
                  key={grant.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-2 text-muted"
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
        </FormSection>
      ) : null}
    </div>
  );
}
