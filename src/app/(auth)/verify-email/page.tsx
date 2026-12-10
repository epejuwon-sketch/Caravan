import type { Metadata } from 'next';
import Link from 'next/link';
import { AuthShell, ConfigurationNotice } from '@/components/auth/auth-shell';
import { VerifyEmailForm } from '@/components/auth/auth-forms';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';

export const metadata: Metadata = { title: 'Confirm your email address' };
export const dynamic = 'force-dynamic';

export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Email confirmation" />;
  }

  const params = await searchParams;
  const token = typeof params.token === 'string' ? params.token : '';
  const csrfToken = await getCsrfToken();

  return (
    <AuthShell
      title="Confirm your email address"
      subtitle="Confirmation links are single use. Confirm with the button below rather than by opening the link repeatedly."
      footer={
        <Link href="/account" className="text-gold-300 underline-offset-4 hover:underline">
          Go to your account
        </Link>
      }
    >
      {token ? (
        <VerifyEmailForm csrfToken={csrfToken} token={token} />
      ) : (
        <div className="space-y-3 text-sm text-muted">
          <p role="alert" className="text-red-200">
            This confirmation link is incomplete.
          </p>
          <p>
            Sign in and request a new link from{' '}
            <Link href="/account" className="text-gold-300 underline-offset-4 hover:underline">
              your account page
            </Link>
            .
          </p>
        </div>
      )}
    </AuthShell>
  );
}
