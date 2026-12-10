import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ProfileForm } from '@/components/account/account-forms';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { ResendVerificationForm } from '@/components/auth/auth-forms';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button-link';
import { FormSection } from '@/components/ui/field';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { describeEmailProvider } from '@/modules/notifications/email';
import {
  listOrganisationsForActor,
  listPendingInvitationsForEmail,
} from '@/modules/organisations/service';
import { organisationRoleLabel, organisationTypeLabel } from '@/modules/organisations/labels';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Your account' };
export const dynamic = 'force-dynamic';

export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ welcome?: string; invitationDeclined?: string }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Your account" />;
  }
  if (viewer.status === 'anonymous') {
    redirect('/sign-in?next=/account');
  }

  const params = await searchParams;
  const { context } = viewer;
  const db = getDb();
  const csrfToken = await getCsrfToken();

  const [organisations, invitations] = await Promise.all([
    listOrganisationsForActor(db, context.actor),
    listPendingInvitationsForEmail(db, context.user.email),
  ]);

  const emailProvider = describeEmailProvider();
  const emailVerified = Boolean(context.user.emailVerifiedAt);

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Your workspace</p>
        <h1 className="font-display text-3xl text-cream sm:text-4xl">{context.user.displayName}</h1>
        <p className="text-sm text-muted">
          {context.user.email} · Platform role:{' '}
          <span className="text-cream">{context.user.platformRole}</span>
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {emailVerified ? (
            <Badge variant="positive">Email confirmed</Badge>
          ) : (
            <Badge variant="warning">Email not confirmed</Badge>
          )}
          <Badge variant="muted">Account {context.user.status}</Badge>
        </div>
      </header>

      {params.welcome ? (
        <p
          role="status"
          className="rounded-sm border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200"
        >
          Account created. Your session is active.
        </p>
      ) : null}
      {params.invitationDeclined ? (
        <p
          role="status"
          className="rounded-sm border border-line bg-ink-900/70 px-4 py-3 text-sm text-muted-strong"
        >
          Invitation declined.
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
        <div className="space-y-6">
          <FormSection title="Profile" description="The name shown on your applications.">
            <ProfileForm csrfToken={csrfToken} displayName={context.user.displayName} />
          </FormSection>

          <FormSection title="Organisations" description="Organisations you own or belong to.">
            {organisations.length === 0 ? (
              <div className="space-y-4">
                <p className="text-sm text-muted">
                  You are not a member of any organisation yet. Creating one gives you owner access
                  to its team and records.
                </p>
                <ButtonLink href="/organisations/new">Create an organisation</ButtonLink>
              </div>
            ) : (
              <ul className="divide-y divide-line">
                {organisations.map((organisation) => (
                  <li
                    key={organisation.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <div>
                      <Link
                        href={`/organisations/${organisation.slug}`}
                        className="font-medium text-cream hover:text-gold-300"
                      >
                        {organisation.name}
                      </Link>
                      <p className="text-xs text-muted">
                        {organisationTypeLabel(organisation.type)} · {organisation.countryCode} ·{' '}
                        {organisation.memberCount} member{organisation.memberCount === 1 ? '' : 's'}
                      </p>
                    </div>
                    <Badge variant={organisation.role === 'owner' ? 'gold' : 'muted'}>
                      {organisationRoleLabel(organisation.role)}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
            {organisations.length > 0 ? (
              <div className="mt-4 flex flex-wrap gap-3">
                <ButtonLink href="/organisations/new" variant="secondary">
                  Create another
                </ButtonLink>
                <ButtonLink href="/organisations" variant="quiet">
                  Manage organisations
                </ButtonLink>
              </div>
            ) : null}
          </FormSection>

          {invitations.length > 0 ? (
            <FormSection
              title="Pending invitations"
              description="Open the invitation link from your email to accept."
            >
              <ul className="divide-y divide-line">
                {invitations.map((invitation) => (
                  <li key={invitation.invitationId} className="py-3">
                    <p className="text-sm text-cream">{invitation.organisationName}</p>
                    <p className="text-xs text-muted">
                      Invited as {organisationRoleLabel(invitation.role)} · expires{' '}
                      {invitation.expiresAt.toISOString().slice(0, 10)}
                    </p>
                  </li>
                ))}
              </ul>
            </FormSection>
          ) : null}
        </div>

        <div className="space-y-6">
          <FormSection title="Email address">
            {emailVerified ? (
              <p className="text-sm text-muted">
                Confirmed. We use this address for sign-in and security notices.
              </p>
            ) : (
              <div className="space-y-4">
                <p className="text-sm text-muted">
                  This address is not confirmed yet. Confirm it so we can send security notices and
                  password resets.
                </p>
                {!emailProvider.configured ? (
                  <p className="rounded-sm border border-gold-500/30 bg-gold-500/5 px-3 py-2 text-xs text-gold-200">
                    {emailProvider.reason}
                  </p>
                ) : null}
                <ResendVerificationForm csrfToken={csrfToken} />
              </div>
            )}
          </FormSection>

          <FormSection title="Security" description="Password, sessions and account status.">
            <ButtonLink href="/account/security" variant="secondary">
              Manage security
            </ButtonLink>
          </FormSection>
        </div>
      </div>
    </div>
  );
}
