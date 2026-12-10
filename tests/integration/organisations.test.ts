import { desc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { AuthorisationError, type Actor } from '@/modules/identity/permissions';
import { hashPassword } from '@/modules/identity/password';
import {
  acceptInvitation,
  changeMemberRole,
  createOrganisation,
  declineInvitation,
  getOrganisationForActor,
  inviteMember,
  leaveOrganisation,
  listMembers,
  listOrganisationsForActor,
  lookupInvitation,
  removeMember,
  revokeInvitation,
  transferOwnership,
  updateOrganisation,
} from '@/modules/organisations/service';
import {
  devEmailOutbox,
  organisationInvitations,
  organisationMembers,
  users,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { createTestDatabase } from './support';

const ENV = {
  EMAIL_PROVIDER: 'outbox',
  ALLOW_EMAIL_OUTBOX: 'true',
  NEXT_PUBLIC_APP_URL: 'https://caravan.test',
  IP_HASH_SALT: 'test-salt',
};

let client: PGlite;
let db: AppDatabase;
let counter = 0;

function nextEmail(label: string): string {
  counter += 1;
  return `${label}-${counter}@example.test`;
}

async function createUser(displayName = 'Test Person'): Promise<{ id: string; email: string }> {
  const email = nextEmail('org');
  const [row] = await db
    .insert(users)
    .values({
      email,
      displayName,
      passwordHash: await hashPassword('a long enough passphrase'),
      status: 'active',
      emailVerifiedAt: new Date(),
    })
    .returning({ id: users.id, email: users.email });
  if (!row) throw new Error('fixture user was not created');
  return row;
}

async function actorFor(user: { id: string }): Promise<Actor> {
  const memberships = await db
    .select({
      organisationId: organisationMembers.organisationId,
      role: organisationMembers.role,
      status: organisationMembers.status,
    })
    .from(organisationMembers)
    .where(eq(organisationMembers.userId, user.id));

  return { userId: user.id, platformRole: 'member', memberships };
}

async function outboxToken(email: string, kind: string, pattern: RegExp): Promise<string> {
  const [row] = await db
    .select({ bodyText: devEmailOutbox.bodyText })
    .from(devEmailOutbox)
    .where(sql`${devEmailOutbox.recipientEmail} = ${email} and ${devEmailOutbox.kind} = ${kind}`)
    .orderBy(desc(devEmailOutbox.createdAt))
    .limit(1);

  const match = row?.bodyText.match(pattern);
  if (!match?.[1]) throw new Error(`no ${kind} token found for ${email}`);
  return match[1];
}

const INVITE_PATTERN = /invitations\/([A-Za-z0-9_-]+)/;

async function createOrg(
  name = 'Acme Ventures',
  values: Record<string, unknown> = {},
): Promise<{
  organisationId: string;
  slug: string;
  owner: { id: string; email: string };
  actor: Actor;
}> {
  const owner = await createUser('Owner Person');
  const actor = await actorFor(owner);
  const result = await createOrganisation(db, {
    actor,
    values: { name, type: 'startup', countryCode: 'NG', ...values },
    ipHash: 'ip-org',
  });
  if (!result.ok) throw new Error(`organisation fixture failed: ${result.message}`);
  return {
    organisationId: result.organisationId,
    slug: result.slug,
    owner,
    actor: await actorFor(owner),
  };
}

async function invite(
  org: { organisationId: string; actor: Actor },
  email: string,
  role = 'member',
): Promise<string> {
  const result = await inviteMember(db, {
    actor: org.actor,
    organisationId: org.organisationId,
    values: { email, role },
    env: ENV,
  });
  if (!result.ok) throw new Error(`invite failed: ${result.message}`);
  return outboxToken(email, 'organisation_invitation', INVITE_PATTERN);
}

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
}, 120_000);

afterAll(async () => {
  await client.close();
});

describe('creating organisations', () => {
  it('makes the creator the owner and records the fact', async () => {
    const org = await createOrg('Aurum Capital');
    expect(org.slug).toBe('aurum-capital');

    const members = await listMembers(db, {
      actor: org.actor,
      organisationId: org.organisationId,
    });
    expect(members).toHaveLength(1);
    expect(members[0]?.role).toBe('owner');
    expect(members[0]?.userId).toBe(org.owner.id);

    const organisations = await listOrganisationsForActor(db, org.actor);
    expect(organisations.map((entry) => entry.slug)).toContain('aurum-capital');
  });

  it('keeps slugs unique when names collide', async () => {
    const first = await createOrg('Same Name Ltd');
    const second = await createOrg('Same Name Ltd');
    expect(second.slug).not.toBe(first.slug);
    expect(second.slug).toBe('same-name-ltd-2');
  });

  it('rejects invalid details with field errors', async () => {
    const owner = await createUser();
    const actor = await actorFor(owner);

    const shortName = await createOrganisation(db, {
      actor,
      values: { name: 'X', type: 'startup', countryCode: 'NG' },
    });
    expect(shortName.ok).toBe(false);
    if (!shortName.ok) {
      expect(shortName.code).toBe('validation');
      expect(shortName.fieldErrors?.name?.length).toBeGreaterThan(0);
    }

    const unknownCountry = await createOrganisation(db, {
      actor,
      values: { name: 'Valid Name', type: 'startup', countryCode: 'ZZ' },
    });
    expect(unknownCountry.ok).toBe(false);
    if (!unknownCountry.ok) {
      expect(unknownCountry.fieldErrors?.countryCode?.length).toBeGreaterThan(0);
    }
  });
});

describe('organisation isolation', () => {
  it('hides an organisation from non-members', async () => {
    const org = await createOrg('Hidden Org');
    const outsider = await createUser();
    const outsiderActor = await actorFor(outsider);

    expect(await getOrganisationForActor(db, outsiderActor, org.slug)).toBeNull();
    await expect(
      listMembers(db, { actor: outsiderActor, organisationId: org.organisationId }),
    ).rejects.toBeInstanceOf(AuthorisationError);
  });

  it('does not let an administrator of one organisation read another', async () => {
    const first = await createOrg('First Org');
    const second = await createOrg('Second Org');

    const outsider = await createUser();
    const token = await invite(first, outsider.email, 'admin');
    const accepted = await acceptInvitation(db, { user: outsider, token });
    expect(accepted.ok).toBe(true);

    const outsiderActor = await actorFor(outsider);
    expect(await getOrganisationForActor(db, outsiderActor, second.slug)).toBeNull();
    await expect(
      listMembers(db, { actor: outsiderActor, organisationId: second.organisationId }),
    ).rejects.toBeInstanceOf(AuthorisationError);
  });

  it('blocks members from changing the organisation profile', async () => {
    const org = await createOrg('Read Only Org');
    const member = await createUser();
    const token = await invite(org, member.email, 'member');
    await acceptInvitation(db, { user: member, token });

    const memberActor = await actorFor(member);
    await expect(
      updateOrganisation(db, {
        actor: memberActor,
        organisationId: org.organisationId,
        values: { name: 'Hijacked Name', type: 'startup', countryCode: 'NG' },
      }),
    ).rejects.toBeInstanceOf(AuthorisationError);
  });

  it('lets the owner update the profile', async () => {
    const org = await createOrg('Editable Org');
    const result = await updateOrganisation(db, {
      actor: org.actor,
      organisationId: org.organisationId,
      values: { name: 'Edited Org', type: 'ngo', countryCode: 'KE' },
    });
    expect(result.ok).toBe(true);

    const detail = await getOrganisationForActor(db, org.actor, org.slug);
    expect(detail?.name).toBe('Edited Org');
    expect(detail?.type).toBe('ngo');
    expect(detail?.countryCode).toBe('KE');
  });
});

describe('invitations', () => {
  it('creates a membership only for the invited address', async () => {
    const org = await createOrg('Invite Org');
    const invited = await createUser('Invited Person');
    const token = await invite(org, invited.email, 'reviewer');

    const lookup = await lookupInvitation(db, token);
    expect(lookup.ok).toBe(true);
    if (!lookup.ok) return;
    expect(lookup.email).toBe(invited.email);

    const wrongPerson = await createUser('Wrong Person');
    const refused = await acceptInvitation(db, { user: wrongPerson, token });
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.code).toBe('forbidden');

    const accepted = await acceptInvitation(db, { user: invited, token });
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    expect(accepted.organisationSlug).toBe(org.slug);

    const members = await listMembers(db, {
      actor: org.actor,
      organisationId: org.organisationId,
    });
    const joined = members.find((member) => member.userId === invited.id);
    expect(joined?.role).toBe('reviewer');

    const reused = await acceptInvitation(db, { user: invited, token });
    expect(reused.ok).toBe(false);
  });

  it('refuses a second pending invitation for the same address', async () => {
    const org = await createOrg('Duplicate Invite Org');
    const invited = await createUser();
    await invite(org, invited.email);

    const second = await inviteMember(db, {
      actor: org.actor,
      organisationId: org.organisationId,
      values: { email: invited.email.toUpperCase(), role: 'member' },
      env: ENV,
    });
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.code).toBe('conflict');
    expect(second.message).toMatch(/already pending/i);
  });

  it('refuses to invite an existing member', async () => {
    const org = await createOrg('Existing Member Org');
    const result = await inviteMember(db, {
      actor: org.actor,
      organisationId: org.organisationId,
      values: { email: org.owner.email, role: 'member' },
      env: ENV,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('conflict');
    expect(result.message).toMatch(/already a member/i);
  });

  it('expires invitations after seven days', async () => {
    const org = await createOrg('Expiring Org');
    const invited = await createUser();
    const token = await invite(org, invited.email);

    const later = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000);
    const lookup = await lookupInvitation(db, token, later);
    expect(lookup.ok).toBe(false);
    if (lookup.ok) return;
    expect(lookup.code).toBe('expired');

    const accepted = await acceptInvitation(db, { user: invited, token, now: later });
    expect(accepted.ok).toBe(false);
  });

  it('records a declined invitation and refuses it afterwards', async () => {
    const org = await createOrg('Declining Org');
    const invited = await createUser();
    const token = await invite(org, invited.email);

    const declined = await declineInvitation(db, { user: invited, token });
    expect(declined.ok).toBe(true);

    const accepted = await acceptInvitation(db, { user: invited, token });
    expect(accepted.ok).toBe(false);

    const members = await listMembers(db, {
      actor: org.actor,
      organisationId: org.organisationId,
    });
    expect(members.map((member) => member.userId)).not.toContain(invited.id);
  });

  it('lets the owner withdraw a pending invitation', async () => {
    const org = await createOrg('Withdraw Org');
    const invited = await createUser();
    const token = await invite(org, invited.email);

    const [row] = await db
      .select({ id: organisationInvitations.id })
      .from(organisationInvitations)
      .where(eq(organisationInvitations.email, invited.email))
      .limit(1);

    const revoked = await revokeInvitation(db, {
      actor: org.actor,
      organisationId: org.organisationId,
      invitationId: row?.id ?? '',
    });
    expect(revoked.ok).toBe(true);

    const accepted = await acceptInvitation(db, { user: invited, token });
    expect(accepted.ok).toBe(false);
  });

  it('refuses invitations from a member without member management rights', async () => {
    const org = await createOrg('No Invite Org');
    const member = await createUser();
    const memberToken = await invite(org, member.email, 'member');
    await acceptInvitation(db, { user: member, token: memberToken });

    const memberActor = await actorFor(member);
    await expect(
      inviteMember(db, {
        actor: memberActor,
        organisationId: org.organisationId,
        values: { email: nextEmail('blocked'), role: 'member' },
        env: ENV,
      }),
    ).rejects.toBeInstanceOf(AuthorisationError);
  });
});

describe('member roles', () => {
  it('lets an owner promote a member and blocks admins from granting admin', async () => {
    const org = await createOrg('Roles Org');
    const first = await createUser('First Member');
    const second = await createUser('Second Member');

    await acceptInvitation(db, { user: first, token: await invite(org, first.email, 'member') });
    await acceptInvitation(db, { user: second, token: await invite(org, second.email, 'member') });

    const members = await listMembers(db, {
      actor: org.actor,
      organisationId: org.organisationId,
    });
    const firstMembership = members.find((member) => member.userId === first.id);
    const secondMembership = members.find((member) => member.userId === second.id);

    const promoted = await changeMemberRole(db, {
      actor: org.actor,
      organisationId: org.organisationId,
      membershipId: firstMembership?.membershipId ?? '',
      role: 'admin',
    });
    expect(promoted.ok).toBe(true);

    const firstActor = await actorFor(first);
    const refused = await changeMemberRole(db, {
      actor: firstActor,
      organisationId: org.organisationId,
      membershipId: secondMembership?.membershipId ?? '',
      role: 'admin',
    });
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.code).toBe('forbidden');
  });

  it('refuses changing your own role', async () => {
    const org = await createOrg('Self Role Org');
    const members = await listMembers(db, {
      actor: org.actor,
      organisationId: org.organisationId,
    });

    const result = await changeMemberRole(db, {
      actor: org.actor,
      organisationId: org.organisationId,
      membershipId: members[0]?.membershipId ?? '',
      role: 'admin',
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('forbidden');
  });
});

describe('owner protection', () => {
  it('refuses to remove or demote the last owner, and blocks their departure', async () => {
    const org = await createOrg('Last Owner Org');

    const removal = await removeMember(db, {
      actor: org.actor,
      organisationId: org.organisationId,
      membershipId:
        (await listMembers(db, { actor: org.actor, organisationId: org.organisationId }))[0]
          ?.membershipId ?? '',
    });
    expect(removal.ok).toBe(false);

    const departure = await leaveOrganisation(db, {
      userId: org.owner.id,
      organisationId: org.organisationId,
    });
    expect(departure.ok).toBe(false);
    if (departure.ok) return;
    expect(departure.code).toBe('last_owner');
  });

  it('transfers ownership and lets the former owner leave', async () => {
    const org = await createOrg('Transfer Org');
    const successor = await createUser('Successor');
    await acceptInvitation(db, {
      user: successor,
      token: await invite(org, successor.email, 'admin'),
    });

    const members = await listMembers(db, {
      actor: org.actor,
      organisationId: org.organisationId,
    });
    const successorMembership = members.find((member) => member.userId === successor.id);

    const transfer = await transferOwnership(db, {
      actor: org.actor,
      organisationId: org.organisationId,
      targetMembershipId: successorMembership?.membershipId ?? '',
    });
    expect(transfer.ok).toBe(true);

    const afterTransfer = await listMembers(db, {
      actor: await actorFor(successor),
      organisationId: org.organisationId,
    });
    expect(afterTransfer.find((member) => member.userId === successor.id)?.role).toBe('owner');
    expect(afterTransfer.find((member) => member.userId === org.owner.id)?.role).toBe('admin');

    const departure = await leaveOrganisation(db, {
      userId: org.owner.id,
      organisationId: org.organisationId,
    });
    expect(departure.ok).toBe(true);
  });
});

describe('removing members', () => {
  it('removes a member and revokes their access immediately', async () => {
    const org = await createOrg('Removal Org');
    const member = await createUser();
    await acceptInvitation(db, { user: member, token: await invite(org, member.email) });

    const members = await listMembers(db, {
      actor: org.actor,
      organisationId: org.organisationId,
    });
    const membership = members.find((entry) => entry.userId === member.id);

    const result = await removeMember(db, {
      actor: org.actor,
      organisationId: org.organisationId,
      membershipId: membership?.membershipId ?? '',
    });
    expect(result.ok).toBe(true);

    expect(await getOrganisationForActor(db, await actorFor(member), org.slug)).toBeNull();
  });
});
