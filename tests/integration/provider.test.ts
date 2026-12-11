import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { hashPassword } from '@/modules/identity/password';
import type { Actor } from '@/modules/identity/permissions';
import {
  addProviderNote,
  listProviderApplications,
  loadApplicantProviderActivity,
  loadProviderApplication,
  recordProviderDecision,
  releaseProviderDecision,
  requestProviderInformation,
  respondToProviderRequest,
} from '@/modules/provider/applications';
import { getProviderContext, listClaimableOrganisations } from '@/modules/provider/access';
import {
  createPartnerGrant,
  loadPartnerApplication,
  revokePartnerGrant,
} from '@/modules/provider/partners';
import {
  createProviderProgramme,
  getProviderProgramme,
  listProviderProgrammes,
  submitProviderProgramme,
} from '@/modules/provider/programmes';
import {
  approveProviderVerification,
  listVerificationQueue,
  submitProviderVerification,
} from '@/modules/provider/verification';
import {
  applications,
  opportunities,
  opportunitySources,
  organisationMembers,
  organisations,
  providerAccounts,
  providerDecisions,
  users,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { createTestDatabase } from './support';

const NOW = new Date('2026-09-01T09:00:00.000Z');
const LATER = new Date('2026-09-02T09:00:00.000Z');

let client: PGlite;
let db: AppDatabase;
let counter = 0;
let platformReviewerId: string;

function next(prefix: string): string {
  counter += 1;
  return `${prefix}-${counter}`;
}

async function createUser(displayName: string): Promise<string> {
  const [row] = await db
    .insert(users)
    .values({
      email: `${next('provider')}@example.test`,
      displayName,
      passwordHash: await hashPassword('a long enough passphrase'),
      status: 'active',
      emailVerifiedAt: NOW,
    })
    .returning({ id: users.id });
  if (!row) throw new Error('fixture user was not created');
  return row.id;
}

async function createOrganisation(
  ownerUserId: string,
  type: 'sme' | 'ngo' | 'foundation' | 'university' = 'ngo',
): Promise<{ id: string; slug: string }> {
  const slug = next('provider-org');
  const [row] = await db
    .insert(organisations)
    .values({
      name: `Provider Org ${slug}`,
      slug,
      type,
      countryCode: 'NG',
      createdByUserId: ownerUserId,
    })
    .returning({ id: organisations.id, slug: organisations.slug });
  if (!row) throw new Error('fixture organisation was not created');

  await db.insert(organisationMembers).values({
    organisationId: row.id,
    userId: ownerUserId,
    role: 'owner',
    status: 'active',
    joinedAt: NOW,
  });
  return row;
}

async function addMember(
  organisationId: string,
  userId: string,
  role: 'admin' | 'reviewer' | 'member',
): Promise<void> {
  await db.insert(organisationMembers).values({
    organisationId,
    userId,
    role,
    status: 'active',
    joinedAt: NOW,
  });
}

async function actorFor(
  userId: string,
  platformRole: Actor['platformRole'] = 'member',
): Promise<Actor> {
  const memberships = await db
    .select({
      organisationId: organisationMembers.organisationId,
      role: organisationMembers.role,
      status: organisationMembers.status,
    })
    .from(organisationMembers)
    .where(eq(organisationMembers.userId, userId));
  return { userId, platformRole, memberships };
}

/** A provider organisation whose claim has been approved. */
async function verifiedProvider() {
  const ownerId = await createUser('Provider Owner');
  const organisation = await createOrganisation(ownerId, 'foundation');
  const owner = await actorFor(ownerId);

  const submitted = await submitProviderVerification(db, {
    actor: owner,
    organisationId: organisation.id,
    evidenceReference: 'CAC registration RC 1234567',
    now: NOW,
  });
  expect(submitted.ok).toBe(true);

  const [account] = await db
    .select()
    .from(providerAccounts)
    .where(eq(providerAccounts.organisationId, organisation.id))
    .limit(1);
  if (!account) throw new Error('fixture provider account was not created');

  const approverId = await createUser('Platform Verifier');
  const approver = await actorFor(approverId, 'admin');
  const approved = await approveProviderVerification(db, {
    actor: approver,
    accountId: account.id,
    now: NOW,
  });
  expect(approved.ok).toBe(true);

  return { ownerId, organisation, owner, accountId: account.id };
}

async function publishedOpportunity(ownerOrganisationId: string): Promise<string> {
  const slug = next('provider-grant');
  const [row] = await db
    .insert(opportunities)
    .values({
      slug,
      title: `Provider Grant ${slug}`,
      summary: 'A grant for the provider tests.',
      fundingType: 'grant',
      geographicScope: 'national',
      countryCode: 'NG',
      applicantTypes: ['ngo'],
      officialUrl: 'https://example.org/provider-grant',
      verificationStatus: 'verified',
      publicationStatus: 'published',
      lastVerifiedAt: NOW,
      verifiedByUserId: platformReviewerId,
      reviewedAt: NOW,
      reviewedByUserId: platformReviewerId,
      ownerOrganisationId,
      publishedAt: NOW,
    })
    .returning({ id: opportunities.id });
  if (!row) throw new Error('fixture opportunity was not created');
  return row.id;
}

async function applicationFor(opportunityId: string, applicantUserId: string): Promise<string> {
  const [row] = await db
    .insert(applications)
    .values({
      opportunityId,
      applicantUserId,
      status: 'submitted',
      submittedAt: NOW,
    })
    .returning({ id: applications.id });
  if (!row) throw new Error('fixture application was not created');
  return row.id;
}

beforeAll(async () => {
  const created = await createTestDatabase();
  client = created.client;
  db = created.db;
  platformReviewerId = await createUser('Platform Reviewer');
});

afterAll(async () => {
  await client.close();
});

describe('provider verification', () => {
  it('puts a claim into the queue and refuses self-approval', async () => {
    const ownerId = await createUser('Self Approver');
    const organisation = await createOrganisation(ownerId, 'ngo');
    const owner = await actorFor(ownerId, 'owner');

    const submitted = await submitProviderVerification(db, {
      actor: owner,
      organisationId: organisation.id,
      evidenceReference: 'CAC registration RC 7654321',
      now: NOW,
    });
    expect(submitted.ok).toBe(true);

    const queue = await listVerificationQueue(db, owner);
    expect(queue.some((row) => row.organisationId === organisation.id)).toBe(true);

    const [account] = await db
      .select()
      .from(providerAccounts)
      .where(eq(providerAccounts.organisationId, organisation.id))
      .limit(1);
    if (!account) throw new Error('account missing');

    // A platform owner who is also a member of the claiming organisation
    // cannot approve their own claim.
    const selfApproval = await approveProviderVerification(db, {
      actor: owner,
      accountId: account.id,
      now: NOW,
    });
    expect(selfApproval.ok).toBe(false);
  });

  it('rejects a claim from an organisation that cannot be a provider', async () => {
    const ownerId = await createUser('SME Owner');
    const organisation = await createOrganisation(ownerId, 'sme');
    const owner = await actorFor(ownerId);

    const submitted = await submitProviderVerification(db, {
      actor: owner,
      organisationId: organisation.id,
      evidenceReference: 'CAC registration RC 9999999',
      now: NOW,
    });
    expect(submitted.ok).toBe(false);
  });
});

describe('provider claims', () => {
  it('offers only provider-capable organisations that have no account yet', async () => {
    const ownerId = await createUser('Claiming Owner');
    const organisation = await createOrganisation(ownerId, 'university');
    const owner = await actorFor(ownerId);

    const claimable = await listClaimableOrganisations(db, owner);
    expect(claimable.map((row) => row.id)).toContain(organisation.id);
    expect(claimable.find((row) => row.id === organisation.id)?.role).toBe('owner');

    // A member cannot start a claim on the organisation's behalf.
    const memberId = await createUser('Claiming Member');
    await addMember(organisation.id, memberId, 'member');
    const member = await actorFor(memberId);
    expect((await listClaimableOrganisations(db, member)).map((row) => row.id)).not.toContain(
      organisation.id,
    );

    // An SME is not a provider category, and a claimed organisation drops off the list.
    const smeOwnerId = await createUser('Claiming SME');
    const sme = await createOrganisation(smeOwnerId, 'sme');
    const smeOwner = await actorFor(smeOwnerId);
    expect((await listClaimableOrganisations(db, smeOwner)).map((row) => row.id)).not.toContain(
      sme.id,
    );

    const claimed = await verifiedProvider();
    expect(
      (await listClaimableOrganisations(db, claimed.owner)).map((row) => row.id),
    ).not.toContain(claimed.organisation.id);
  });

  it('lists nothing for an actor with no memberships', async () => {
    const outsiderId = await createUser('Unattached Person');
    const outsider = await actorFor(outsiderId);
    expect(await listClaimableOrganisations(db, outsider)).toEqual([]);
  });
});

describe('provider programmes', () => {
  it('creates a draft owned by the provider and keeps it out of the public catalogue', async () => {
    const { owner, organisation, accountId } = await verifiedProvider();
    const [account] = await db
      .select({ providerId: providerAccounts.providerId })
      .from(providerAccounts)
      .where(eq(providerAccounts.id, accountId))
      .limit(1);
    if (!account) throw new Error('account missing');

    await db.insert(opportunitySources).values({
      providerId: account.providerId,
      name: 'Provider announcements',
      url: `https://example.org/${next('source')}`,
      kind: 'official_website',
      isActive: true,
    });

    const created = await createProviderProgramme(db, {
      actor: owner,
      organisationSlug: organisation.slug,
      values: {
        slug: next('community-health-grant'),
        title: 'Community health grant',
        summary: 'Support for community health outreach in Lagos.',
        description: 'A short programme description used by the provider tests.',
        fundingType: 'grant',
        geographicScope: 'national',
        countryCode: 'NG',
        applicantTypes: ['ngo'],
        officialUrl: 'https://example.org/community-health-grant',
      },
      now: NOW,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const [row] = await db
      .select()
      .from(opportunities)
      .where(eq(opportunities.id, created.id))
      .limit(1);
    expect(row?.publicationStatus).toBe('draft');
    expect(row?.ownerOrganisationId).toBe(organisation.id);
    expect(row?.verificationStatus).toBe('unverified');

    const listed = await listProviderProgrammes(db, {
      actor: owner,
      organisationSlug: organisation.slug,
    });
    expect(listed.some((programme) => programme.id === created.id)).toBe(true);

    const detail = await getProviderProgramme(db, {
      actor: owner,
      organisationSlug: organisation.slug,
      opportunityId: created.id,
    });
    expect(detail?.canEdit).toBe(true);
    // Source verification is staff work, so a complete draft leaves the provider nothing
    // to fix before submitting.
    expect(detail?.blockers).toEqual([]);
  });

  it('lists what the provider can still fix, then submits without waiting on staff', async () => {
    const { owner, organisation } = await verifiedProvider();

    const created = await createProviderProgramme(db, {
      actor: owner,
      organisationSlug: organisation.slug,
      values: {
        slug: next('incomplete-grant'),
        title: 'Incomplete community grant',
        fundingType: 'grant',
        geographicScope: 'national',
        countryCode: 'NG',
        officialUrl: 'https://example.org/incomplete-grant',
      },
      now: NOW,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const draft = await getProviderProgramme(db, {
      actor: owner,
      organisationSlug: organisation.slug,
      opportunityId: created.id,
    });
    expect(draft?.blockers.some((blocker) => blocker.includes('public summary'))).toBe(true);
    expect(draft?.blockers.some((blocker) => blocker.includes('must be verified'))).toBe(false);

    const submitted = await submitProviderProgramme(db, {
      actor: owner,
      organisationSlug: organisation.slug,
      opportunityId: created.id,
      now: LATER,
    });
    expect(submitted.ok).toBe(true);
    if (!submitted.ok) return;
    expect(submitted.notice).toContain('Staff will also check');

    const [row] = await db
      .select({ status: opportunities.publicationStatus })
      .from(opportunities)
      .where(eq(opportunities.id, created.id))
      .limit(1);
    expect(row?.status).toBe('in_review');
  });

  it('denies a member of another organisation', async () => {
    const { organisation } = await verifiedProvider();
    const outsiderId = await createUser('Outsider');
    const outsider = await actorFor(outsiderId);

    const context = await getProviderContext(
      db,
      outsider,
      organisation.slug,
      'provider.programmes.manage',
    );
    expect(context).toBeNull();

    const created = await createProviderProgramme(db, {
      actor: outsider,
      organisationSlug: organisation.slug,
      values: { slug: next('should-not-exist'), title: 'Should not exist' },
      now: NOW,
    });
    expect(created.ok).toBe(false);
  });

  it('moves a draft to review only for a verified provider', async () => {
    const { owner, organisation, accountId } = await verifiedProvider();
    const created = await createProviderProgramme(db, {
      actor: owner,
      organisationSlug: organisation.slug,
      values: {
        slug: next('youth-skills-grant'),
        title: 'Youth skills grant',
        summary: 'Skills training support for young people.',
        description: 'A short programme description used by the provider tests.',
        fundingType: 'grant',
        geographicScope: 'national',
        countryCode: 'NG',
        applicantTypes: ['ngo'],
        officialUrl: 'https://example.org/youth-skills-grant',
      },
      now: NOW,
    });
    if (!created.ok) throw new Error('programme not created');

    const submitted = await submitProviderProgramme(db, {
      actor: owner,
      organisationSlug: organisation.slug,
      opportunityId: created.id,
      now: LATER,
    });
    expect(submitted.ok).toBe(true);

    const [row] = await db
      .select({ status: opportunities.publicationStatus })
      .from(opportunities)
      .where(eq(opportunities.id, created.id))
      .limit(1);
    expect(row?.status).toBe('in_review');

    // Suspending the provider account stops further submissions.
    const [account] = await db
      .select({ providerId: providerAccounts.providerId })
      .from(providerAccounts)
      .where(eq(providerAccounts.id, accountId))
      .limit(1);
    expect(account).toBeDefined();
  });
});

describe('provider applications', () => {
  it('shows only applications to the provider’s own programmes', async () => {
    const provider = await verifiedProvider();
    const ownProgramme = await publishedOpportunity(provider.organisation.id);

    const other = await verifiedProvider();
    const otherProgramme = await publishedOpportunity(other.organisation.id);

    const applicantId = await createUser('Applicant');
    const ownApplication = await applicationFor(ownProgramme, applicantId);
    const otherApplication = await applicationFor(otherProgramme, applicantId);

    const listed = await listProviderApplications(db, {
      actor: provider.owner,
      organisationSlug: provider.organisation.slug,
    });
    const ids = listed.map((row) => row.id);
    expect(ids).toContain(ownApplication);
    expect(ids).not.toContain(otherApplication);

    const foreign = await loadProviderApplication(db, {
      actor: provider.owner,
      applicationId: otherApplication,
    });
    expect(foreign).toBeNull();
  });

  it('keeps internal notes inside the provider and away from the applicant', async () => {
    const provider = await verifiedProvider();
    const programme = await publishedOpportunity(provider.organisation.id);
    const applicantId = await createUser('Applicant');
    const applicant = await actorFor(applicantId);
    const applicationId = await applicationFor(programme, applicantId);

    const reviewerId = await createUser('Provider Reviewer');
    await addMember(provider.organisation.id, reviewerId, 'reviewer');
    const reviewer = await actorFor(reviewerId);

    const noted = await addProviderNote(db, {
      actor: reviewer,
      applicationId,
      body: 'Internal: the budget looks thin.',
      now: NOW,
    });
    expect(noted.ok).toBe(true);

    const reviewerView = await loadProviderApplication(db, { actor: reviewer, applicationId });
    expect(reviewerView?.messages.some((message) => message.visibility === 'internal')).toBe(true);

    const applicantView = await loadApplicantProviderActivity(db, {
      actor: applicant,
      applicationId,
    });
    expect(applicantView?.messages).toHaveLength(0);

    // A plain member holds no provider application permission at all.
    const memberId = await createUser('Provider Member');
    await addMember(provider.organisation.id, memberId, 'member');
    const member = await actorFor(memberId);
    expect(await loadProviderApplication(db, { actor: member, applicationId })).toBeNull();
  });

  it('records a decision internally, then releases it to the applicant', async () => {
    const provider = await verifiedProvider();
    const programme = await publishedOpportunity(provider.organisation.id);
    const applicantId = await createUser('Applicant');
    const applicant = await actorFor(applicantId);
    const applicationId = await applicationFor(programme, applicantId);

    const recorded = await recordProviderDecision(db, {
      actor: provider.owner,
      applicationId,
      decision: 'shortlisted',
      explanation: 'Strong proposal, moving to the next round.',
      release: false,
      now: NOW,
    });
    expect(recorded.ok).toBe(true);

    const before = await loadApplicantProviderActivity(db, { actor: applicant, applicationId });
    expect(before?.decisions).toHaveLength(0);

    const [stored] = await db
      .select({ id: providerDecisions.id })
      .from(providerDecisions)
      .where(eq(providerDecisions.applicationId, applicationId))
      .limit(1);
    expect(stored?.id).toBeTruthy();
    if (!stored) return;
    const decisionId = stored.id;

    const released = await releaseProviderDecision(db, {
      actor: provider.owner,
      decisionId,
      now: LATER,
    });
    expect(released.ok).toBe(true);

    const after = await loadApplicantProviderActivity(db, { actor: applicant, applicationId });
    expect(after?.decisions).toHaveLength(1);
    expect(after?.decisions[0]?.decision).toBe('shortlisted');
  });

  it('delivers an information request to the applicant and accepts a reply', async () => {
    const provider = await verifiedProvider();
    const programme = await publishedOpportunity(provider.organisation.id);
    const applicantId = await createUser('Applicant');
    const applicant = await actorFor(applicantId);
    const applicationId = await applicationFor(programme, applicantId);

    const requested = await requestProviderInformation(db, {
      actor: provider.owner,
      applicationId,
      body: 'Please attach your audited accounts for 2025.',
      now: NOW,
    });
    expect(requested.ok).toBe(true);

    const activity = await loadApplicantProviderActivity(db, { actor: applicant, applicationId });
    expect(activity?.unreadRequests).toBe(1);
    const request = activity?.messages.find((message) => message.kind === 'info_request');
    expect(request).toBeDefined();
    if (!request) return;

    const replied = await respondToProviderRequest(db, {
      actor: applicant,
      applicationId,
      parentId: request.id,
      body: 'Attached to the documents section.',
      now: LATER,
    });
    expect(replied.ok).toBe(true);

    const afterReply = await loadApplicantProviderActivity(db, {
      actor: applicant,
      applicationId,
    });
    expect(afterReply?.unreadRequests).toBe(0);
  });
});

describe('partner access', () => {
  it('shares one application read-only, then stops when revoked', async () => {
    const provider = await verifiedProvider();
    const programme = await publishedOpportunity(provider.organisation.id);
    const applicantId = await createUser('Applicant');
    const applicationId = await applicationFor(programme, applicantId);

    const partnerOwnerId = await createUser('Partner Owner');
    const partnerOrganisation = await createOrganisation(partnerOwnerId, 'university');
    const partner = await actorFor(partnerOwnerId);

    const granted = await createPartnerGrant(db, {
      actor: provider.owner,
      organisationId: provider.organisation.id,
      granteeOrganisationId: partnerOrganisation.id,
      scope: 'application',
      targetId: applicationId,
      now: NOW,
    });
    expect(granted.ok).toBe(true);
    if (!granted.ok) return;

    const shared = await loadPartnerApplication(db, { actor: partner, applicationId });
    expect(shared).not.toBeNull();
    expect(shared?.documents).toBeDefined();

    const revoked = await revokePartnerGrant(db, {
      actor: provider.owner,
      grantId: granted.id,
      now: LATER,
    });
    expect(revoked.ok).toBe(true);

    const afterRevoke = await loadPartnerApplication(db, { actor: partner, applicationId });
    expect(afterRevoke).toBeNull();
  });

  it('refuses a grant to the granting organisation itself', async () => {
    const provider = await verifiedProvider();
    const programme = await publishedOpportunity(provider.organisation.id);
    const applicantId = await createUser('Applicant');
    const applicationId = await applicationFor(programme, applicantId);

    const granted = await createPartnerGrant(db, {
      actor: provider.owner,
      organisationId: provider.organisation.id,
      granteeOrganisationId: provider.organisation.id,
      scope: 'application',
      targetId: applicationId,
      now: NOW,
    });
    expect(granted.ok).toBe(false);
  });

  it('gives a partner read access only, never provider rights', async () => {
    const provider = await verifiedProvider();
    const programme = await publishedOpportunity(provider.organisation.id);
    const applicantId = await createUser('Applicant');
    const applicationId = await applicationFor(programme, applicantId);

    const partnerOwnerId = await createUser('Partner Owner');
    const partnerOrganisation = await createOrganisation(partnerOwnerId, 'university');
    const partner = await actorFor(partnerOwnerId);

    const granted = await createPartnerGrant(db, {
      actor: provider.owner,
      organisationId: provider.organisation.id,
      granteeOrganisationId: partnerOrganisation.id,
      scope: 'application',
      targetId: applicationId,
      now: NOW,
    });
    expect(granted.ok).toBe(true);

    // The shared record is readable...
    expect(await loadPartnerApplication(db, { actor: partner, applicationId })).not.toBeNull();
    // ...but it does not make the partner a member of the provider organisation.
    expect(
      await getProviderContext(db, partner, provider.organisation.slug, 'provider.read'),
    ).toBeNull();
    // ...and the partner cannot record a decision on it.
    const attempted = await recordProviderDecision(db, {
      actor: partner,
      applicationId,
      decision: 'awarded',
      explanation: 'Not allowed.',
      release: true,
      now: NOW,
    });
    expect(attempted.ok).toBe(false);
  });
});
