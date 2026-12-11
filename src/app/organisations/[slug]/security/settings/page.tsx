import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { OrganisationNav } from '@/components/reviews/org-nav';
import { OrganisationSecuritySettingsForm } from '@/components/organisations/security-forms';
import { EmptyState } from '@/components/empty-state';
import { FormSection } from '@/components/ui/field';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { getOrganisationForActor, listMembers } from '@/modules/organisations/service';
import { canManageOrganisationSecurity } from '@/modules/olaji/organisation/access';
import { loadOrganisationSecuritySettings } from '@/modules/olaji/organisation/settings';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Organisation security settings' };
export const dynamic = 'force-dynamic';

export default async function OrganisationSecuritySettingsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Organisation security settings" />;
  }
  if (viewer.status === 'anonymous') {
    const { slug } = await params;
    redirect(`/sign-in?next=/organisations/${slug}/security/settings`);
  }

  const { slug } = await params;
  const db = getDb();
  const organisation = await getOrganisationForActor(
    db,
    viewer.context.actor,
    slug,
    'org.security.read',
  );
  if (!organisation) notFound();

  const actor = viewer.context.actor;
  const [settings, members, csrfToken] = await Promise.all([
    loadOrganisationSecuritySettings(db, { actor, organisationId: organisation.id }),
    listMembers(db, { actor, organisationId: organisation.id }),
    getCsrfToken(),
  ]);

  const canManage = canManageOrganisationSecurity(actor, organisation.id);

  const contactOptions = members
    .filter((member) => member.status === 'active')
    .map((member) => ({
      value: member.userId,
      label: `${member.displayName} (${member.role})`,
    }));

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">{organisation.name}</p>
        <h1 className="font-display text-3xl text-cream">Security settings</h1>
        <p className="max-w-2xl text-sm text-muted">
          These preferences shape what this organisation sees and who hears about a finding. They
          cannot change how CARAVAN detects, investigates or retains anything.
        </p>
        <OrganisationNav slug={organisation.slug} role={organisation.role} current="security" />
        <p className="text-sm">
          <Link
            href={`/organisations/${organisation.slug}/security`}
            className="text-gold-300 underline-offset-4 hover:underline"
          >
            Back to the security console
          </Link>
        </p>
      </header>

      {canManage ? (
        <OrganisationSecuritySettingsForm
          csrfToken={csrfToken}
          organisationId={organisation.id}
          slug={organisation.slug}
          members={contactOptions}
          settings={{
            contactUserId: settings.contactUserId,
            notifyNewFindings: settings.notifyNewFindings,
            memberDetail: settings.memberDetail,
          }}
        />
      ) : (
        <FormSection
          title="Read-only"
          description="Only an owner or administrator of this organisation can change these preferences."
        >
          <EmptyState
            title="You can view, not change"
            description="The current preferences are shown on the console. Ask an owner or administrator if they should change."
          />
        </FormSection>
      )}
    </div>
  );
}
