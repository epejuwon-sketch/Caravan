import type { Metadata } from 'next';
import Link from 'next/link';
import { AuthShell, ConfigurationNotice } from '@/components/auth/auth-shell';
import { ForgotPasswordForm } from '@/components/auth/auth-forms';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';

export const metadata: Metadata = { title: 'Reset your password' };
export const dynamic = 'force-dynamic';

export default async function ForgotPasswordPage() {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Password reset" />;
  }

  const csrfToken = await getCsrfToken();

  return (
    <AuthShell
      title="Reset your password"
      subtitle="Enter the email address on your account and we will create a single-use reset link."
      footer={
        <>
          Remembered it?{' '}
          <Link href="/sign-in" className="text-gold-300 underline-offset-4 hover:underline">
            Back to sign in
          </Link>
        </>
      }
    >
      <ForgotPasswordForm csrfToken={csrfToken} />
    </AuthShell>
  );
}
