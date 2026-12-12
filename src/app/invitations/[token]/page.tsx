import type { Metadata } from 'next';
import Link from 'next/link';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { DeclineInvitationButton } from '@/components/organisations/action-buttons';
import { AcceptInvitationForm } from '@/components/organisations/organisation-forms';
import { Badge } from '@/components/ui/badge';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { lookupInvitation } from '@/modules/organisations/service';
import { ORGANISATION_ROLE_LABELS } from '@/modules/organisations/labels';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Organisation invitation' };
export const dynamic = 'force-dynamic';

export default async function InvitationPage({ params }: { params: Promise<{ token: string }> }) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Invitations" />;
  }

  const { token } = await params;
  const db = getDb();
  const invitation = await lookupInvitation(db, token);

  return (
    <div className="container-page max-w-xl space-y-6 py-14">
      <p className="eyebrow">Invitation</p>

      {!invitation.ok ? (
        <>
          <h1 className="font-display text-3xl text-cream">This invitation cannot be used</h1>
          <p role="alert" className="text-sm text-red-200">
            {invitation.message}
          </p>
          <p className="text-sm text-muted">
            <Link href="/account" className="text-gold-300 underline-offset-4 hover:underline">
              Go to your account
            </Link>
          </p>
        </>
      ) : (
        <>
          <h1 className="font-display text-3xl text-cream">Join {invitation.organisationName}</h1>
          <p className="text-sm text-muted">
            {invitation.invitedByName
              ? `${invitation.invitedByName} invited ${invitation.email}`
              : `This invitation is for ${invitation.email}`}{' '}
            as <Badge variant="gold">{ORGANISATION_ROLE_LABELS[invitation.role]}</Badge>
          </p>

          {viewer.status === 'anonymous' ? (
            <div className="space-y-3 rounded-sm border border-line bg-ink-900/70 p-5">
              <p className="text-sm text-muted-strong">
                Sign in with <span className="text-cream">{invitation.email}</span> to accept this
                invitation.
              </p>
              <Link
                href={`/sign-in?next=${encodeURIComponent(`/invitations/${token}`)}`}
                className="inline-flex rounded-sm border border-gold-500 bg-gold-500 px-4 py-2.5 text-sm font-semibold text-ink-950 hover:bg-gold-400"
              >
                Sign in
              </Link>
            </div>
          ) : viewer.context.user.email.toLowerCase() === invitation.email.toLowerCase() ? (
            <div className="space-y-4 rounded-sm border border-line bg-ink-900/70 p-5">
              <AcceptInvitationForm csrfToken={await getCsrfToken()} token={token} />
              <div className="border-t border-line pt-4">
                <DeclineInvitationButton csrfToken={await getCsrfToken()} token={token} />
              </div>
            </div>
          ) : (
            <div className="space-y-3 rounded-sm border border-amber-700/60 bg-amber-500/10 p-5">
              <p className="text-sm text-amber-100">
                You are signed in as {viewer.context.user.email}, but this invitation was sent to{' '}
                {invitation.email}. Sign in with the invited address to accept it.
              </p>
              <p className="text-xs text-amber-200/80">
                Invitations are bound to the invited address so they cannot be forwarded to another
                account.
              </p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
