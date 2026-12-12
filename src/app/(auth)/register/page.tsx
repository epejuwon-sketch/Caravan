import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AuthShell, ConfigurationNotice } from '@/components/auth/auth-shell';
import { RegisterForm } from '@/components/auth/auth-forms';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';

export const metadata: Metadata = { title: 'Create an account' };
export const dynamic = 'force-dynamic';

export default async function RegisterPage() {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Registration" />;
  }
  if (viewer.status === 'authenticated') {
    redirect('/account');
  }

  const csrfToken = await getCsrfToken();

  return (
    <AuthShell
      title="Create your account"
      subtitle="Free to start. Discover verified funding opportunities and keep your applications organised."
      footer={
        <>
          Already registered?{' '}
          <Link href="/sign-in" className="text-gold-300 underline-offset-4 hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      <RegisterForm csrfToken={csrfToken} />
    </AuthShell>
  );
}
