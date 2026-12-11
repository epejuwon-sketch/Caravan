import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { ProfileCompleteness } from '@/components/profile/profile-completeness';
import { ProfileForm } from '@/components/profile/profile-form';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { loadProfile } from '@/modules/profiles/service';
import { loadProfileReference } from '@/modules/profiles/reference';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Applicant profile' };
export const dynamic = 'force-dynamic';

export default async function ProfilePage() {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Applicant profiles" />;
  }
  if (viewer.status === 'anonymous') {
    redirect('/sign-in?next=/profile');
  }

  const db = getDb();
  const [profile, reference, csrfToken] = await Promise.all([
    loadProfile(db, viewer.context.actor, null),
    loadProfileReference(db),
    getCsrfToken(),
  ]);

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-2">
        <p className="eyebrow">Applicant profile</p>
        <h1 className="font-display text-3xl text-cream">Your applicant profile</h1>
        <p className="max-w-2xl text-sm text-muted">
          This profile is private. It is compared against the requirements each published, verified
          record states, and nothing here is shown to other users or to funding providers.
        </p>
      </header>

      <ProfileCompleteness profile={profile} />

      <ProfileForm
        csrfToken={csrfToken}
        profile={profile}
        organisationId={null}
        countries={reference.countries}
        regions={reference.regions}
        currencies={reference.currencies}
      />
    </div>
  );
}
