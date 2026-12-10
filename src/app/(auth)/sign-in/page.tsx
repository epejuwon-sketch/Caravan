import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AuthShell, ConfigurationNotice } from '@/components/auth/auth-shell';
import { SignInForm } from '@/components/auth/auth-forms';
import { safeRedirectPath } from '@/modules/identity/constants';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';

export const metadata: Metadata = { title: 'Sign in' };
export const dynamic = 'force-dynamic';

const NOTICES: Record<string, string> = {
  reset: 'Your password was changed. Sign in with the new password.',
  verified: 'Email address confirmed. Sign in to continue.',
  signedOutAll: 'Every session was signed out.',
};

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{
    next?: string;
    reset?: string;
    verified?: string;
    signedOutAll?: string;
  }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Sign in" />;
  }

  const params = await searchParams;
  const next = safeRedirectPath(params.next, '/account');

  if (viewer.status === 'authenticated') {
    redirect(next);
  }

  const csrfToken = await getCsrfToken();
  const notice = params.reset
    ? NOTICES.reset
    : params.verified
      ? NOTICES.verified
      : params.signedOutAll
        ? NOTICES.signedOutAll
        : null;

  return (
    <AuthShell
      title="Sign in"
      subtitle="Access your saved opportunities, applications and organisations."
      footer={
        <>
          New to CARAVAN?{' '}
          <Link href="/register" className="text-gold-300 underline-offset-4 hover:underline">
            Create an account
          </Link>
        </>
      }
    >
      {notice ? (
        <p
          role="status"
          className="mb-4 rounded-sm border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200"
        >
          {notice}
        </p>
      ) : null}
      <SignInForm csrfToken={csrfToken} next={next} />
    </AuthShell>
  );
}
