import type { Metadata } from 'next';
import Link from 'next/link';
import { AuthShell, ConfigurationNotice } from '@/components/auth/auth-shell';
import { ResetPasswordForm } from '@/components/auth/auth-forms';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';

export const metadata: Metadata = { title: 'Choose a new password' };
export const dynamic = 'force-dynamic';

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Password reset" />;
  }

  const params = await searchParams;
  const token = typeof params.token === 'string' ? params.token : '';
  const csrfToken = await getCsrfToken();

  return (
    <AuthShell
      title="Choose a new password"
      subtitle="This link works once and expires one hour after it was created."
      footer={
        <Link href="/sign-in" className="text-gold-300 underline-offset-4 hover:underline">
          Back to sign in
        </Link>
      }
    >
      {token ? (
        <ResetPasswordForm csrfToken={csrfToken} token={token} />
      ) : (
        <div className="space-y-3 text-sm text-muted">
          <p role="alert" className="text-red-200">
            This reset link is incomplete.
          </p>
          <p>
            Request a new one from{' '}
            <Link
              href="/forgot-password"
              className="text-gold-300 underline-offset-4 hover:underline"
            >
              the password reset page
            </Link>
            .
          </p>
        </div>
      )}
    </AuthShell>
  );
}
