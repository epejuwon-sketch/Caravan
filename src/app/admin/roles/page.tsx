import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { asc } from 'drizzle-orm';
import { PlatformRoleForm } from '@/components/admin/role-form';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { Badge } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { getDb } from '@/server/db/client';
import { users } from '@/server/db/schema';

export const metadata: Metadata = { title: 'Platform roles' };
export const dynamic = 'force-dynamic';

export default async function PlatformRolesPage() {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Platform administration" />;
  }
  if (viewer.status === 'anonymous') {
    redirect('/sign-in?next=/admin/roles');
  }

  const { context } = viewer;

  if (context.user.platformRole !== 'owner') {
    return (
      <div className="container-page max-w-xl space-y-4 py-16">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-2xl text-cream">You do not have access</h1>
        <p className="text-sm text-muted">
          Platform role assignment is limited to platform owners and is recorded in the audit log.
        </p>
        <p className="text-sm text-muted">
          <Link href="/account" className="text-gold-300 underline-offset-4 hover:underline">
            Back to your account
          </Link>
        </p>
      </div>
    );
  }

  const db = getDb();
  const csrfToken = await getCsrfToken();
  const accounts = await db
    .select({
      id: users.id,
      displayName: users.displayName,
      email: users.email,
      platformRole: users.platformRole,
      status: users.status,
    })
    .from(users)
    .orderBy(asc(users.createdAt))
    .limit(200);

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-2">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-3xl text-cream">Platform roles</h1>
        <p className="max-w-2xl text-sm text-muted">
          Member, reviewer and admin access can be assigned here. Owner access is granted only
          through the audited bootstrap command, and nobody can change their own role.
        </p>
      </header>

      <FormSection title="Accounts" description={`${accounts.length} account(s) shown.`}>
        <ul className="divide-y divide-line">
          {accounts.map((account) => (
            <li key={account.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="text-sm text-cream">
                  {account.displayName}
                  {account.id === context.user.id ? (
                    <span className="ml-2 text-xs text-muted">(you)</span>
                  ) : null}
                </p>
                <p className="text-xs text-muted">{account.email}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={account.platformRole === 'owner' ? 'gold' : 'muted'}>
                  {account.platformRole}
                </Badge>
                <Badge variant={account.status === 'active' ? 'positive' : 'warning'}>
                  {account.status}
                </Badge>
                {account.id === context.user.id || account.platformRole === 'owner' ? (
                  <span className="text-xs text-muted">Managed outside this screen</span>
                ) : (
                  <PlatformRoleForm
                    csrfToken={csrfToken}
                    userId={account.id}
                    currentRole={account.platformRole}
                  />
                )}
              </div>
            </li>
          ))}
        </ul>
      </FormSection>

      <p className="text-xs text-muted">
        Suspension and reinstatement are not exposed in this milestone. The service layer enforces
        them and the administration console arrives in milestone 9.
      </p>
    </div>
  );
}
