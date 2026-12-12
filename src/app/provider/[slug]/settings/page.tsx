import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { FormSection } from '@/components/ui/field';
import { ButtonLink } from '@/components/ui/button-link';
import { ProviderNav, VerificationBadge } from '@/components/provider/provider-nav';
import { canOrganisation } from '@/modules/identity/permissions';
import { listMembers } from '@/modules/organisations/service';
import { loadProviderPage } from '@/modules/provider/page-access';

export const metadata: Metadata = { title: 'Provider settings' };
export const dynamic = 'force-dynamic';

export default async function ProviderSettingsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const access = await loadProviderPage(slug);
  if (access.kind === 'unconfigured') return <ConfigurationNotice feature="Provider settings" />;
  if (access.kind === 'anonymous') redirect(`/sign-in?next=/provider/${slug}/settings`);
  if (access.kind === 'not_found') notFound();

  const { context } = access;
  const members = await listMembers(access.db, {
    actor: access.actor,
    organisationId: context.organisation.id,
  });

  return (
    <div className="container-page max-w-4xl space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Funding provider</p>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-display text-3xl text-cream">Settings</h1>
          <VerificationBadge status={context.account.status} />
        </div>
        <p className="max-w-2xl text-sm text-muted">
          The provider account is attached to an ordinary organisation. Names, branding and member
          invitations are managed in the organisation settings, not here.
        </p>
        <ProviderNav slug={slug} role={context.role} current="settings" />
      </header>

      <FormSection title="Provider record" description="What CARAVAN holds about this provider.">
        <dl className="grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted">Provider name</dt>
            <dd className="text-cream">{context.provider.name}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Provider type</dt>
            <dd className="text-cream">{context.provider.type.replace(/_/g, ' ')}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Website</dt>
            <dd className="text-cream">{context.provider.websiteUrl ?? 'Not stated'}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Organisation</dt>
            <dd className="text-cream">{context.organisation.name}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Your role</dt>
            <dd className="text-cream">{context.role.replace(/_/g, ' ')}</dd>
          </div>
        </dl>
        <div className="mt-4 flex flex-wrap gap-3">
          <ButtonLink href={`/organisations/${slug}/settings`} variant="secondary">
            Organisation settings
          </ButtonLink>
          <ButtonLink href={`/provider/${slug}/verification`} variant="secondary">
            Verification
          </ButtonLink>
        </div>
      </FormSection>

      <FormSection
        title="Members"
        description="Who can act for this provider, and what each role may do."
      >
        <ul className="divide-y divide-line text-sm">
          {members.map((member) => (
            <li
              key={member.membershipId}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <span className="text-cream">
                {member.displayName} <span className="text-xs text-muted">{member.email}</span>
              </span>
              <span className="text-xs text-muted">
                {member.role.replace(/_/g, ' ')} · {member.status}
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-xs text-muted">
          Reviewer members can read and comment on assigned applications. Recording a provider
          decision needs an administrator. Verification claims need an owner or administrator.
        </p>
      </FormSection>

      <FormSection title="What this portal does not do">
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
          <li>It does not publish a programme. Platform staff verify the source and publish it.</li>
          <li>It does not move money or confirm an award to anyone outside CARAVAN.</li>
          <li>It does not email applicants; notifications are in-app only.</li>
          <li>
            It does not change your organisation’s public profile — use{' '}
            <Link href={`/organisations/${slug}/settings`} className="text-gold-300 underline">
              organisation settings
            </Link>
            .
          </li>
        </ul>
      </FormSection>

      {canOrganisation(context.role, 'provider.settings.manage') ? null : (
        <p className="text-xs text-muted">
          Changing provider settings needs the organisation owner or administrator role.
        </p>
      )}
    </div>
  );
}
