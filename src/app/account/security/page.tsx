import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ChangePasswordForm, DeactivateAccountForm } from '@/components/account/account-forms';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { Badge } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import { revokeAllSessionsAction, revokeSessionAction } from '@/app/actions/auth-actions';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { listActiveSessions } from '@/modules/identity/session-service';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Account security' };
export const dynamic = 'force-dynamic';

function formatDate(value: Date): string {
  return value.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

function describeUserAgent(userAgent: string | null): string {
  if (!userAgent) return 'Unknown device';
  if (/Edg\//.test(userAgent)) return 'Microsoft Edge';
  if (/Chrome\//.test(userAgent)) return 'Chrome';
  if (/Firefox\//.test(userAgent)) return 'Firefox';
  if (/Safari\//.test(userAgent)) return 'Safari';
  return 'Browser';
}

export default async function AccountSecurityPage({
  searchParams,
}: {
  searchParams: Promise<{ revoked?: string }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Account security" />;
  }
  if (viewer.status === 'anonymous') {
    redirect('/sign-in?next=/account/security');
  }

  const params = await searchParams;
  const { context } = viewer;
  const db = getDb();
  const csrfToken = await getCsrfToken();
  const sessions = await listActiveSessions(db, context.user.id, {
    currentSessionId: context.session.id,
  });

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-2">
        <p className="eyebrow">Account</p>
        <h1 className="font-display text-3xl text-cream">Security</h1>
        <p className="text-sm text-muted">
          <Link href="/account" className="text-gold-300 underline-offset-4 hover:underline">
            Back to account
          </Link>
        </p>
      </header>

      {params.revoked ? (
        <p
          role="status"
          className="rounded-sm border border-line bg-ink-900/70 px-4 py-3 text-sm text-muted-strong"
        >
          Session signed out.
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <FormSection title="Password" description="Changing it signs out every other session.">
          <ChangePasswordForm csrfToken={csrfToken} />
        </FormSection>

        <FormSection title="Active sessions" description="Every browser signed in to this account.">
          <ul className="divide-y divide-line">
            {sessions.map((session) => (
              <li
                key={session.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <div className="space-y-1">
                  <p className="flex items-center gap-2 text-sm text-cream">
                    {describeUserAgent(session.userAgent)}
                    {session.isCurrent ? <Badge variant="gold">This device</Badge> : null}
                  </p>
                  <p className="text-xs text-muted">
                    Last used {formatDate(session.lastUsedAt)} · expires{' '}
                    {formatDate(session.expiresAt)}
                  </p>
                </div>
                <form action={revokeSessionAction}>
                  <input type="hidden" name="csrfToken" value={csrfToken} />
                  <input type="hidden" name="sessionId" value={session.id} />
                  <button
                    type="submit"
                    className="rounded-sm border border-line-strong px-3 py-1.5 text-xs text-muted-strong transition-colors hover:border-gold-500 hover:text-cream"
                  >
                    Sign out
                  </button>
                </form>
              </li>
            ))}
          </ul>
          <form action={revokeAllSessionsAction} className="mt-4">
            <input type="hidden" name="csrfToken" value={csrfToken} />
            <button
              type="submit"
              className="rounded-sm border border-line-strong px-3 py-1.5 text-xs text-muted-strong transition-colors hover:border-gold-500 hover:text-cream"
            >
              Sign out everywhere
            </button>
          </form>
        </FormSection>
      </div>

      <FormSection
        title="Deactivate account"
        description="This ends every session immediately and marks the account inactive."
      >
        <DeactivateAccountForm csrfToken={csrfToken} />
      </FormSection>
    </div>
  );
}
