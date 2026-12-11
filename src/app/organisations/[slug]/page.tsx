import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import {
  LeaveOrganisationButton,
  RemoveMemberButton,
  RevokeInvitationButton,
} from '@/components/organisations/action-buttons';
import {
  InviteMemberForm,
  MemberRoleForm,
  TransferOwnershipForm,
} from '@/components/organisations/organisation-forms';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button-link';
import { FormSection } from '@/components/ui/field';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { canOrganisation } from '@/modules/identity/permissions';
import {
  getOrganisationForActor,
  listInvitations,
  listMembers,
} from '@/modules/organisations/service';
import { ORGANISATION_ROLE_LABELS, organisationTypeLabel } from '@/modules/organisations/labels';
import { getDb } from '@/server/db/client';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  return { title: `${slug} · Organisation` };
}

export default async function OrganisationPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Organisations" />;
  }
  if (viewer.status === 'anonymous') {
    const { slug } = await params;
    redirect(`/sign-in?next=/organisations/${slug}`);
  }

  const { slug } = await params;
  const query = await searchParams;
  const { context } = viewer;
  const db = getDb();

  const organisation = await getOrganisationForActor(db, context.actor, slug);
  if (!organisation) {
    notFound();
  }

  const [members, invitations, csrfToken] = await Promise.all([
    listMembers(db, { actor: context.actor, organisationId: organisation.id }),
    canOrganisation(organisation.role, 'org.members.manage')
      ? listInvitations(db, { actor: context.actor, organisationId: organisation.id })
      : Promise.resolve([]),
    getCsrfToken(),
  ]);

  const canManageMembers = canOrganisation(organisation.role, 'org.members.manage');
  const canUpdate = canOrganisation(organisation.role, 'org.update');
  const isOwner = organisation.role === 'owner';
  const activeMembers = members.filter((member) => member.status === 'active');
  const otherMembers = activeMembers.filter((member) => member.userId !== context.user.id);
  const roleOptions =
    organisation.role === 'owner'
      ? [
          { value: 'member', label: ORGANISATION_ROLE_LABELS.member },
          { value: 'reviewer', label: ORGANISATION_ROLE_LABELS.reviewer },
          { value: 'admin', label: ORGANISATION_ROLE_LABELS.admin },
        ]
      : [
          { value: 'member', label: ORGANISATION_ROLE_LABELS.member },
          { value: 'reviewer', label: ORGANISATION_ROLE_LABELS.reviewer },
        ];

  const banners: string[] = [];
  if (query.joined) banners.push('You joined this organisation.');
  if (query.memberRemoved) banners.push('Member removed.');
  if (query.invitationRevoked) banners.push('Invitation withdrawn.');
  if (query.leaveBlocked) {
    banners.push('You are the only owner. Transfer ownership to another member before leaving.');
  }

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Organisation</p>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-display text-3xl text-cream">{organisation.name}</h1>
          <Badge variant={isOwner ? 'gold' : 'muted'}>
            {ORGANISATION_ROLE_LABELS[organisation.role]}
          </Badge>
          {organisation.verifiedAt ? (
            <Badge variant="positive">Verified organisation</Badge>
          ) : (
            <Badge variant="muted">Not verified</Badge>
          )}
        </div>
        <p className="text-sm text-muted">
          {organisationTypeLabel(organisation.type)} · {organisation.countryCode} ·{' '}
          {organisation.memberCount} active member{organisation.memberCount === 1 ? '' : 's'}
        </p>
        {organisation.description ? (
          <p className="max-w-2xl text-sm text-muted-strong">{organisation.description}</p>
        ) : null}
        <div className="flex flex-wrap gap-3 pt-2">
          <ButtonLink href={`/organisations/${organisation.slug}/dashboard`}>
            Organisation overview
          </ButtonLink>
          {canUpdate ? (
            <ButtonLink href={`/organisations/${organisation.slug}/settings`} variant="secondary">
              Organisation settings
            </ButtonLink>
          ) : null}
          <ButtonLink href={`/organisations/${organisation.slug}/profile`} variant="secondary">
            Applicant profile
          </ButtonLink>
          <ButtonLink href={`/organisations/${organisation.slug}/analytics`} variant="secondary">
            Reporting
          </ButtonLink>
          <ButtonLink href="/organisations" variant="quiet">
            All organisations
          </ButtonLink>
        </div>
      </header>

      {banners.map((banner) => (
        <p
          key={banner}
          role="status"
          className="rounded-sm border border-line bg-ink-900/70 px-4 py-3 text-sm text-muted-strong"
        >
          {banner}
        </p>
      ))}

      <div className="grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
        <FormSection
          title="Team members"
          description="Roles decide what each person can see and change."
        >
          <ul className="divide-y divide-line">
            {members.map((member) => (
              <li
                key={member.membershipId}
                className="flex flex-wrap items-center justify-between gap-3 py-3"
              >
                <div>
                  <p className="text-sm text-cream">
                    {member.displayName}
                    {member.userId === context.user.id ? (
                      <span className="ml-2 text-xs text-muted">(you)</span>
                    ) : null}
                  </p>
                  <p className="text-xs text-muted">{member.email}</p>
                  <p className="text-xs text-muted">
                    {ORGANISATION_ROLE_LABELS[member.role]}
                    {member.status !== 'active' ? ` · ${member.status}` : ''}
                  </p>
                </div>
                {canManageMembers &&
                member.userId !== context.user.id &&
                member.status === 'active' ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {member.role === 'owner' ? (
                      <Badge variant="gold">Owner</Badge>
                    ) : (
                      <MemberRoleForm
                        csrfToken={csrfToken}
                        organisationId={organisation.id}
                        slug={organisation.slug}
                        membershipId={member.membershipId}
                        currentRole={member.role}
                        options={roleOptions}
                      />
                    )}
                    <RemoveMemberButton
                      csrfToken={csrfToken}
                      organisationId={organisation.id}
                      slug={organisation.slug}
                      membershipId={member.membershipId}
                      name={member.displayName}
                    />
                  </div>
                ) : (
                  <Badge variant={member.role === 'owner' ? 'gold' : 'muted'}>
                    {ORGANISATION_ROLE_LABELS[member.role]}
                  </Badge>
                )}
              </li>
            ))}
          </ul>

          <div className="mt-6 border-t border-line pt-4">
            <LeaveOrganisationButton
              csrfToken={csrfToken}
              organisationId={organisation.id}
              slug={organisation.slug}
            />
          </div>
        </FormSection>

        <div className="space-y-6">
          {canManageMembers ? (
            <FormSection title="Invite a member" description="They must sign in with this address.">
              <InviteMemberForm
                csrfToken={csrfToken}
                organisationId={organisation.id}
                slug={organisation.slug}
                canInviteAdmin={isOwner}
              />
            </FormSection>
          ) : null}

          {canManageMembers ? (
            <FormSection title="Pending invitations">
              {invitations.length === 0 ? (
                <p className="text-sm text-muted">No pending invitations.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {invitations.map((invitation) => (
                    <li
                      key={invitation.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-3"
                    >
                      <div>
                        <p className="text-sm text-cream">{invitation.email}</p>
                        <p className="text-xs text-muted">
                          {ORGANISATION_ROLE_LABELS[invitation.role]} ·{' '}
                          {invitation.status === 'expired'
                            ? 'expired'
                            : `expires ${invitation.expiresAt.toISOString().slice(0, 10)}`}
                        </p>
                      </div>
                      <RevokeInvitationButton
                        csrfToken={csrfToken}
                        organisationId={organisation.id}
                        slug={organisation.slug}
                        invitationId={invitation.id}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </FormSection>
          ) : null}

          {isOwner ? (
            <FormSection title="Ownership" description="Transferring ownership makes you an admin.">
              <TransferOwnershipForm
                csrfToken={csrfToken}
                organisationId={organisation.id}
                slug={organisation.slug}
                members={otherMembers.map((member) => ({
                  membershipId: member.membershipId,
                  label: `${member.displayName} (${member.email})`,
                }))}
              />
            </FormSection>
          ) : null}

          <FormSection title="Record" description="Facts stored for this organisation.">
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-muted">Created</dt>
                <dd className="text-cream">{organisation.createdAt.toISOString().slice(0, 10)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted">Verification</dt>
                <dd className="text-cream">
                  {organisation.verifiedAt ? 'Verified' : 'Not verified'}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted">Website</dt>
                <dd className="truncate text-cream">
                  {organisation.websiteUrl ? (
                    <a
                      href={organisation.websiteUrl}
                      className="text-gold-300 underline-offset-4 hover:underline"
                      rel="noopener noreferrer nofollow"
                      target="_blank"
                    >
                      {organisation.websiteUrl}
                    </a>
                  ) : (
                    'Not provided'
                  )}
                </dd>
              </div>
            </dl>
            <p className="mt-4 text-xs text-muted">
              Organisation records are private to their members.{' '}
              <Link
                href="/organisations"
                className="text-gold-300 underline-offset-4 hover:underline"
              >
                Back to all organisations
              </Link>
            </p>
          </FormSection>
        </div>
      </div>
    </div>
  );
}
