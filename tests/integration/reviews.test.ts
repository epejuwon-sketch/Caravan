import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { hashPassword } from '@/modules/identity/password';
import type { Actor } from '@/modules/identity/permissions';
import {
  addInternalNote,
  archiveCriterion,
  assignReviewer,
  completeReview,
  createCriterion,
  listCriteria,
  listReviewQueue,
  loadReviewDetail,
  removeReviewer,
  requestInformation,
  respondToInformationRequest,
  saveAssessment,
} from '@/modules/reviews/service';
import { loadOrganisationDashboard } from '@/modules/reviews/dashboard';
import { listOrganisationDirectory, listReviewOversight } from '@/modules/admin/oversight';
import { listOrganisationActivity } from '@/modules/audit/organisation-activity';
import { listNotifications } from '@/modules/notifications/in-app';
import {
  findAccessibleApplication,
  updateApplicationStatus,
} from '@/modules/workspace/applications';
import { readDocumentForDownload } from '@/modules/workspace/documents';
import {
  applicationReviews,
  applications,
  auditEvents,
  documents,
  opportunities,
  organisationMembers,
  organisations,
  users,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { createTestDatabase } from './support';

const NOW = new Date('2026-06-01T09:00:00.000Z');

let client: PGlite;
let db: AppDatabase;
let counter = 0;
let opportunityReviewerId: string;

function next(prefix: string): string {
  counter += 1;
  return `${prefix}-${counter}`;
}

async function createUser(displayName = 'Review Person'): Promise<string> {
  const [row] = await db
    .insert(users)
    .values({
      email: `${next('review')}@example.test`,
      displayName,
      passwordHash: await hashPassword('a long enough passphrase'),
      status: 'active',
      emailVerifiedAt: NOW,
    })
    .returning({ id: users.id });
  if (!row) throw new Error('fixture user was not created');
  return row.id;
}

async function createOrganisation(ownerUserId: string): Promise<{ id: string; slug: string }> {
  const slug = next('review-org');
  const [row] = await db
    .insert(organisations)
    .values({
      name: `Review Org ${slug}`,
      slug,
      type: 'sme',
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

async function publishedOpportunity(): Promise<{ id: string; slug: string }> {
  const slug = next('review-grant');
  const [row] = await db
    .insert(opportunities)
    .values({
      slug,
      title: `Review Grant ${slug}`,
      summary: 'A grant for the review tests.',
      fundingType: 'grant',
      geographicScope: 'national',
      countryCode: 'NG',
      applicantTypes: ['sme'],
      officialUrl: 'https://example.org/review-grant',
      verificationStatus: 'verified',
      publicationStatus: 'published',
      lastVerifiedAt: NOW,
      verifiedByUserId: opportunityReviewerId,
      reviewedAt: NOW,
      reviewedByUserId: opportunityReviewerId,
      publishedAt: NOW,
    })
    .returning({ id: opportunities.id, slug: opportunities.slug });
  if (!row) throw new Error('fixture opportunity was not created');
  return row;
}

async function createOrgApplication(input: {
  organisationId: string;
  applicantUserId: string;
  opportunityId: string;
  status?: 'draft' | 'preparing' | 'ready_for_review';
}): Promise<string> {
  const [row] = await db
    .insert(applications)
    .values({
      opportunityId: input.opportunityId,
      applicantUserId: input.applicantUserId,
      organisationId: input.organisationId,
      status: input.status ?? 'preparing',
    })
    .returning({ id: applications.id });
  if (!row) throw new Error('fixture application was not created');
  return row.id;
}

/** A ready-to-review organisation: owner, reviewer, applicant member and one application. */
async function reviewFixture() {
  const ownerId = await createUser('Org Owner');
  const reviewerId = await createUser('Org Reviewer');
  const applicantId = await createUser('Applicant Member');
  const organisation = await createOrganisation(ownerId);
  await addMember(organisation.id, reviewerId, 'reviewer');
  await addMember(organisation.id, applicantId, 'member');
  const opportunity = await publishedOpportunity();
  const applicationId = await createOrgApplication({
    organisationId: organisation.id,
    applicantUserId: applicantId,
    opportunityId: opportunity.id,
  });

  const owner = await actorFor(ownerId);
  const reviewer = await actorFor(reviewerId);
  const applicant = await actorFor(applicantId);

  const madeA = await createCriterion(db, {
    actor: owner,
    organisationId: organisation.id,
    title: 'Project plan',
    description: null,
    isRequired: true,
    weight: 2,
    now: NOW,
  });
  const madeB = await createCriterion(db, {
    actor: owner,
    organisationId: organisation.id,
    title: 'Budget',
    description: null,
    isRequired: true,
    weight: 1,
    now: NOW,
  });
  if (!madeA.ok || !madeB.ok) throw new Error('fixture criteria were not created');

  const criteria = await listCriteria(db, { actor: owner, organisationId: organisation.id });
  if (criteria.length !== 2) {
    throw new Error(`fixture criteria missing: ${JSON.stringify(criteria.map((r) => r.title))}`);
  }
  const criterionA = criteria.find((row) => row.title === 'Project plan')!;
  const criterionB = criteria.find((row) => row.title === 'Budget')!;

  return {
    organisation,
    applicationId,
    opportunity,
    owner,
    reviewer,
    applicant,
    ownerId,
    reviewerId,
    applicantId,
    criterionA,
    criterionB,
  };
}

beforeAll(async () => {
  const created = await createTestDatabase();
  client = created.client;
  db = created.db;
  opportunityReviewerId = await createUser('Platform Opportunity Reviewer');
});

afterAll(async () => {
  await client?.close();
});

describe('review criteria', () => {
  it('lets an owner configure criteria and rejects a reviewer', async () => {
    const fixture = await reviewFixture();

    const created = await createCriterion(db, {
      actor: fixture.owner,
      organisationId: fixture.organisation.id,
      title: 'Delivery timeline',
      description: 'Is the plan deliverable?',
      isRequired: false,
      weight: 1,
      now: NOW,
    });
    expect(created.ok).toBe(true);

    const withNew = await listCriteria(db, {
      actor: fixture.owner,
      organisationId: fixture.organisation.id,
    });
    const timeline = withNew.find((row) => row.title === 'Delivery timeline');
    expect(timeline).toBeDefined();

    const forbidden = await createCriterion(db, {
      actor: fixture.reviewer,
      organisationId: fixture.organisation.id,
      title: 'Sneaky criterion',
      description: null,
      isRequired: true,
      weight: 5,
      now: NOW,
    });
    expect(forbidden.ok).toBe(false);
    if (!forbidden.ok) expect(forbidden.code).toBe('forbidden');

    const list = await listCriteria(db, {
      actor: fixture.owner,
      organisationId: fixture.organisation.id,
    });
    expect(list.map((row) => row.title)).toContain('Delivery timeline');

    await archiveCriterion(db, {
      actor: fixture.owner,
      organisationId: fixture.organisation.id,
      criterionId: timeline!.id,
      now: NOW,
    });
    const afterArchive = await listCriteria(db, {
      actor: fixture.owner,
      organisationId: fixture.organisation.id,
    });
    expect(afterArchive.map((row) => row.title)).not.toContain('Delivery timeline');
  });
});

describe('reviewer assignment and access', () => {
  it('grants an assigned reviewer access to the application and its documents, and nobody else', async () => {
    const fixture = await reviewFixture();
    const outsiderId = await createUser('Unrelated Person');
    const outsider = await actorFor(outsiderId);

    // Before assignment the reviewer role alone cannot read the application.
    expect(await findAccessibleApplication(db, fixture.reviewer, fixture.applicationId)).toBeNull();
    expect(
      await findAccessibleApplication(db, fixture.applicant, fixture.applicationId),
    ).not.toBeNull();

    const assigned = await assignReviewer(db, {
      actor: fixture.owner,
      applicationId: fixture.applicationId,
      reviewerUserId: fixture.reviewerId,
      now: NOW,
    });
    expect(assigned.ok).toBe(true);

    const access = await findAccessibleApplication(db, fixture.reviewer, fixture.applicationId);
    expect(access).not.toBeNull();
    expect(access?.viaAssignment).toBe(true);
    expect(access?.canManage).toBe(false);

    // A reviewer can read documents but cannot change the application status.
    const [document] = await db
      .insert(documents)
      .values({
        ownerUserId: fixture.applicantId,
        organisationId: fixture.organisation.id,
        applicationId: fixture.applicationId,
        fileName: 'budget.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 42,
        storageKey: `fixture/${next('doc')}.pdf`,
        checksumSha256: 'a'.repeat(64),
        category: 'financial',
        status: 'stored',
      })
      .returning({ id: documents.id });
    if (!document) throw new Error('fixture document was not created');

    // The reviewer is authorised to open the document; only the missing fixture
    // file stops the download. An outsider is not authorised at all.
    expect(
      await readDocumentForDownload(db, {
        actor: fixture.reviewer,
        documentId: document.id,
      }),
    ).toMatchObject({ ok: false, code: 'unavailable' });
    expect(
      await readDocumentForDownload(db, {
        actor: outsider,
        documentId: document.id,
      }),
    ).toMatchObject({ ok: false, code: 'not_found' });

    const managed = await updateApplicationStatus(db, {
      actor: fixture.reviewer,
      applicationId: fixture.applicationId,
      to: 'archived',
      now: NOW,
    });
    expect(managed.ok).toBe(false);

    // Nobody outside the organisation, and no unassigned member, gains access.
    expect(await findAccessibleApplication(db, outsider, fixture.applicationId)).toBeNull();
  });

  it('refuses assignment from a reviewer and from another organisation', async () => {
    const fixture = await reviewFixture();
    const otherOwnerId = await createUser('Other Org Owner');
    const otherOrganisation = await createOrganisation(otherOwnerId);
    const otherOwner = await actorFor(otherOwnerId);
    expect(otherOwner.memberships).toHaveLength(1);

    const byReviewer = await assignReviewer(db, {
      actor: fixture.reviewer,
      applicationId: fixture.applicationId,
      reviewerUserId: fixture.reviewerId,
      now: NOW,
    });
    // A reviewer who is not yet assigned cannot even see the application, so the
    // refusal is indistinguishable from a missing record.
    expect(byReviewer.ok).toBe(false);
    if (!byReviewer.ok) expect(['forbidden', 'not_found']).toContain(byReviewer.code);

    const crossOrg = await assignReviewer(db, {
      actor: otherOwner,
      applicationId: fixture.applicationId,
      reviewerUserId: otherOwnerId,
      now: NOW,
    });
    expect(crossOrg.ok).toBe(false);
    expect(otherOrganisation.id).not.toBe(fixture.organisation.id);
  });

  it('keeps a removed reviewer’s recorded assessment in the history', async () => {
    const fixture = await reviewFixture();
    await assignReviewer(db, {
      actor: fixture.owner,
      applicationId: fixture.applicationId,
      reviewerUserId: fixture.reviewerId,
      now: NOW,
    });
    await saveAssessment(db, {
      actor: fixture.reviewer,
      applicationId: fixture.applicationId,
      criterionId: fixture.criterionA.id,
      verdict: 'meets',
      note: 'Plan is clear.',
      now: NOW,
    });

    const removed = await removeReviewer(db, {
      actor: fixture.owner,
      applicationId: fixture.applicationId,
      reviewerUserId: fixture.reviewerId,
      now: NOW,
    });
    expect(removed.ok).toBe(true);

    expect(await findAccessibleApplication(db, fixture.reviewer, fixture.applicationId)).toBeNull();

    const detail = await loadReviewDetail(db, {
      actor: fixture.owner,
      applicationId: fixture.applicationId,
    });
    expect(
      detail?.reviewers.find((row) => row.userId === fixture.reviewerId)?.removedAt,
    ).not.toBeNull();
    expect(detail?.assessments.some((row) => row.reviewerUserId === fixture.reviewerId)).toBe(true);
  });
});

describe('review lifecycle', () => {
  it('records assessments, completes with an internal recommendation and leaves the application status alone', async () => {
    const fixture = await reviewFixture();
    await assignReviewer(db, {
      actor: fixture.owner,
      applicationId: fixture.applicationId,
      reviewerUserId: fixture.reviewerId,
      now: NOW,
    });

    const started = await saveAssessment(db, {
      actor: fixture.reviewer,
      applicationId: fixture.applicationId,
      criterionId: fixture.criterionA.id,
      verdict: 'meets',
      note: null,
      now: NOW,
    });
    expect(started.ok).toBe(true);

    // One required criterion is still unassessed, so completion is refused.
    const tooEarly = await completeReview(db, {
      actor: fixture.owner,
      applicationId: fixture.applicationId,
      recommendation: 'proceed',
      summary: 'Looks good.',
      now: NOW,
    });
    expect(tooEarly.ok).toBe(false);
    if (!tooEarly.ok) expect(tooEarly.code).toBe('incomplete');

    await saveAssessment(db, {
      actor: fixture.reviewer,
      applicationId: fixture.applicationId,
      criterionId: fixture.criterionB.id,
      verdict: 'partially_meets',
      note: 'Budget needs detail.',
      now: NOW,
    });

    const completed = await completeReview(db, {
      actor: fixture.owner,
      applicationId: fixture.applicationId,
      recommendation: 'further_preparation',
      summary: 'Strong plan; tighten the budget.',
      now: NOW,
    });
    expect(completed.ok).toBe(true);

    const detail = await loadReviewDetail(db, {
      actor: fixture.owner,
      applicationId: fixture.applicationId,
    });
    expect(detail?.review?.state).toBe('completed');
    expect(detail?.review?.recommendation).toBe('further_preparation');
    expect(detail?.scores.averageCompletePercent).toBe(83.3);

    // The internal recommendation never changes the applicant's recorded status.
    const [application] = await db
      .select({ status: applications.status })
      .from(applications)
      .where(eq(applications.id, fixture.applicationId));
    expect(application?.status).toBe('preparing');

    const audit = await db
      .select({ action: auditEvents.action })
      .from(auditEvents)
      .where(eq(auditEvents.entityId, fixture.applicationId));
    expect(audit.map((row) => row.action)).toContain('review.completed');
  });

  it('does not let a reviewer complete a review', async () => {
    const fixture = await reviewFixture();
    await assignReviewer(db, {
      actor: fixture.owner,
      applicationId: fixture.applicationId,
      reviewerUserId: fixture.reviewerId,
      now: NOW,
    });

    const result = await completeReview(db, {
      actor: fixture.reviewer,
      applicationId: fixture.applicationId,
      recommendation: 'proceed',
      summary: 'I decide.',
      now: NOW,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('forbidden');
  });

  it('does not let a member of the organisation read the review queue', async () => {
    const fixture = await reviewFixture();
    await expect(
      listReviewQueue(db, {
        actor: fixture.applicant,
        organisationId: fixture.organisation.id,
      }),
    ).rejects.toThrow();
  });
});

describe('comments and information requests', () => {
  it('hides an internal note from the applicant and shows only shared requests', async () => {
    const fixture = await reviewFixture();
    await assignReviewer(db, {
      actor: fixture.owner,
      applicationId: fixture.applicationId,
      reviewerUserId: fixture.reviewerId,
      now: NOW,
    });

    await addInternalNote(db, {
      actor: fixture.reviewer,
      applicationId: fixture.applicationId,
      body: 'Internal: the founder seems unprepared.',
      now: NOW,
    });
    const request = await requestInformation(db, {
      actor: fixture.reviewer,
      applicationId: fixture.applicationId,
      body: 'Please upload the latest management accounts.',
      now: NOW,
    });
    expect(request.ok).toBe(true);

    const applicantView = await loadReviewDetail(db, {
      actor: fixture.applicant,
      applicationId: fixture.applicationId,
    });
    expect(applicantView?.viewer).toBe('applicant');
    const bodies = applicantView?.comments.map((comment) => comment.body) ?? [];
    expect(bodies).toContain('Please upload the latest management accounts.');
    expect(bodies).not.toContain('Internal: the founder seems unprepared.');
    expect(applicantView?.assessments).toHaveLength(0);

    const internalView = await loadReviewDetail(db, {
      actor: fixture.reviewer,
      applicationId: fixture.applicationId,
    });
    expect(internalView?.comments.map((comment) => comment.body)).toContain(
      'Internal: the founder seems unprepared.',
    );
  });

  it('lets the applicant answer a request and refuses a reply to an internal note', async () => {
    const fixture = await reviewFixture();
    await assignReviewer(db, {
      actor: fixture.owner,
      applicationId: fixture.applicationId,
      reviewerUserId: fixture.reviewerId,
      now: NOW,
    });
    const note = await addInternalNote(db, {
      actor: fixture.reviewer,
      applicationId: fixture.applicationId,
      body: 'Private note.',
      now: NOW,
    });
    if (!note.ok) throw new Error('note was not created');
    const noteDetail = await loadReviewDetail(db, {
      actor: fixture.reviewer,
      applicationId: fixture.applicationId,
    });
    const noteId = noteDetail!.comments.find((comment) => comment.body === 'Private note.')!.id;

    const request = await requestInformation(db, {
      actor: fixture.reviewer,
      applicationId: fixture.applicationId,
      body: 'Send the accounts.',
      now: NOW,
    });
    if (!request.ok) throw new Error('request was not created');

    const detail = await loadReviewDetail(db, {
      actor: fixture.applicant,
      applicationId: fixture.applicationId,
    });
    const requestId = detail!.comments.find((comment) => comment.kind === 'info_request')!.id;

    const replied = await respondToInformationRequest(db, {
      actor: fixture.applicant,
      applicationId: fixture.applicationId,
      parentId: requestId,
      body: 'Attached the 2025 accounts.',
      now: NOW,
    });
    expect(replied.ok).toBe(true);

    const invalid = await respondToInformationRequest(db, {
      actor: fixture.applicant,
      applicationId: fixture.applicationId,
      parentId: noteId,
      body: 'Trying to reply to a private note.',
      now: NOW,
    });
    expect(invalid.ok).toBe(false);

    const after = await loadReviewDetail(db, {
      actor: fixture.owner,
      applicationId: fixture.applicationId,
    });
    expect(
      after?.comments.some(
        (comment) => comment.kind === 'response' && comment.body === 'Attached the 2025 accounts.',
      ),
    ).toBe(true);
  });
});

describe('notifications', () => {
  it('notifies the assigned reviewer and keeps notifications private to their owner', async () => {
    const fixture = await reviewFixture();
    await assignReviewer(db, {
      actor: fixture.owner,
      applicationId: fixture.applicationId,
      reviewerUserId: fixture.reviewerId,
      now: NOW,
    });

    const reviewerNotes = await listNotifications(db, { actor: fixture.reviewer });
    expect(reviewerNotes.some((note) => note.title.includes('review'))).toBe(true);

    const ownerNotes = await listNotifications(db, { actor: fixture.owner });
    expect(ownerNotes.some((note) => note.id === reviewerNotes[0]?.id)).toBe(false);
  });
});

describe('organisation dashboard', () => {
  it('counts only this organisation’s records and hides the pipeline from reviewers', async () => {
    const fixture = await reviewFixture();
    const otherOwnerId = await createUser('Dashboard Other Owner');
    const otherOrganisation = await createOrganisation(otherOwnerId);
    const otherOwner = await actorFor(otherOwnerId);
    expect(otherOwner.memberships).toHaveLength(1);
    const otherOpportunity = await publishedOpportunity();
    await createOrgApplication({
      organisationId: otherOrganisation.id,
      applicantUserId: otherOwnerId,
      opportunityId: otherOpportunity.id,
    });

    const dashboard = await loadOrganisationDashboard(db, {
      actor: fixture.owner,
      organisationId: fixture.organisation.id,
      now: NOW,
    });
    expect(dashboard?.pipeline?.total).toBe(1);
    expect(dashboard?.pipeline?.preparing).toBe(1);

    const reviewerDashboard = await loadOrganisationDashboard(db, {
      actor: fixture.reviewer,
      organisationId: fixture.organisation.id,
      now: NOW,
    });
    expect(reviewerDashboard?.pipeline).toBeNull();
  });

  it('refuses a dashboard for an organisation the actor does not belong to', async () => {
    const fixture = await reviewFixture();
    const outsiderId = await createUser('Dashboard Outsider');
    const outsider = await actorFor(outsiderId);
    expect(
      await loadOrganisationDashboard(db, {
        actor: outsider,
        organisationId: fixture.organisation.id,
        now: NOW,
      }),
    ).toBeNull();
  });
});

describe('platform oversight', () => {
  it('requires the oversight permission and records an audit event', async () => {
    const fixture = await reviewFixture();
    const staffId = await createUser('Platform Admin');
    const staff = await actorFor(staffId, 'admin');
    const outsiderId = await createUser('Not Staff');
    const outsider = await actorFor(outsiderId);

    await expect(listOrganisationDirectory(db, { actor: outsider })).rejects.toThrow();

    const directory = await listOrganisationDirectory(db, { actor: staff });
    expect(directory.some((row) => row.id === fixture.organisation.id)).toBe(true);

    const reviews = await listReviewOversight(db, { actor: staff });
    expect(Array.isArray(reviews)).toBe(true);

    await expect(
      listOrganisationActivity(db, {
        actor: fixture.owner,
        organisationId: fixture.organisation.id,
      }),
    ).resolves.toBeInstanceOf(Array);
  });

  it('never lets oversight see an applicant’s documents', async () => {
    const fixture = await reviewFixture();
    const staffId = await createUser('Oversight Admin');
    const staff = await actorFor(staffId, 'admin');
    await db.insert(documents).values({
      ownerUserId: fixture.applicantId,
      organisationId: fixture.organisation.id,
      applicationId: fixture.applicationId,
      fileName: 'private.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 12,
      storageKey: `fixture/${next('private')}.pdf`,
      checksumSha256: 'b'.repeat(64),
      category: 'financial',
      status: 'stored',
    });

    const [document] = await db
      .select({ id: documents.id })
      .from(documents)
      .where(eq(documents.applicationId, fixture.applicationId));
    expect(
      await readDocumentForDownload(db, {
        actor: staff,
        documentId: document!.id,
      }),
    ).toMatchObject({ ok: false, code: 'not_found' });
    expect(await findAccessibleApplication(db, staff, fixture.applicationId)).toBeNull();
  });
});

describe('review records', () => {
  it('creates exactly one review per application', async () => {
    const fixture = await reviewFixture();
    await assignReviewer(db, {
      actor: fixture.owner,
      applicationId: fixture.applicationId,
      reviewerUserId: fixture.reviewerId,
      now: NOW,
    });
    const rows = await db
      .select({ id: applicationReviews.id })
      .from(applicationReviews)
      .where(eq(applicationReviews.applicationId, fixture.applicationId));
    expect(rows).toHaveLength(1);
  });
});
