import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { hashPassword } from '@/modules/identity/password';
import type { Actor } from '@/modules/identity/permissions';
import {
  addApplicantTask,
  addMissingRequirements,
  createApplication,
  deleteApplication,
  findAccessibleApplication,
  listApplications,
  loadApplicationDetail,
  updateApplicationStatus,
  updateChecklistItem,
} from '@/modules/workspace/applications';
import {
  deleteDocument,
  listDocuments,
  readDocumentForDownload,
  uploadDocument,
} from '@/modules/workspace/documents';
import {
  applicantProfiles,
  auditEvents,
  eligibilityRequirements,
  opportunities,
  organisationMembers,
  organisations,
  users,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { createTestDatabase } from './support';

const NOW = new Date('2026-04-01T09:00:00.000Z');
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x25]);

let client: PGlite;
let db: AppDatabase;
let storageDir: string;
let reviewerId: string;
let counter = 0;

function slug(prefix: string): string {
  counter += 1;
  return `${prefix}-${counter}`;
}

async function createUser(
  displayName = 'Workspace Person',
): Promise<{ id: string; email: string }> {
  counter += 1;
  const email = `workspace-${counter}@example.test`;
  const [row] = await db
    .insert(users)
    .values({
      email,
      displayName,
      passwordHash: await hashPassword('a long enough passphrase'),
      status: 'active',
      emailVerifiedAt: NOW,
    })
    .returning({ id: users.id, email: users.email });
  if (!row) throw new Error('fixture user was not created');
  return row;
}

async function actorFor(userId: string): Promise<Actor> {
  const memberships = await db
    .select({
      organisationId: organisationMembers.organisationId,
      role: organisationMembers.role,
      status: organisationMembers.status,
    })
    .from(organisationMembers)
    .where(eq(organisationMembers.userId, userId));

  return { userId, platformRole: 'member', memberships };
}

async function giveProfile(userId: string, organisationId: string | null = null): Promise<void> {
  await db.insert(applicantProfiles).values({
    userId,
    organisationId,
    applicantType: 'sme',
    countryCode: 'NG',
    registrationStatus: 'registered',
    registrationTypes: ['CAC'],
    sectors: ['Agriculture'],
  });
}

async function publishedOpportunity(
  options: {
    withRequirements?: boolean;
    publicationStatus?: 'published' | 'draft';
  } = {},
): Promise<{ id: string; slug: string }> {
  const opportunitySlug = slug('e2e-grant');
  const [row] = await db
    .insert(opportunities)
    .values({
      slug: opportunitySlug,
      title: 'Workspace Test Grant',
      summary: 'A grant for the workspace tests.',
      fundingType: 'grant',
      geographicScope: 'national',
      countryCode: 'NG',
      applicantTypes: ['sme'],
      officialUrl: 'https://example.org/workspace-grant',
      verificationStatus: 'verified',
      publicationStatus: options.publicationStatus ?? 'published',
      lastVerifiedAt: NOW,
      verifiedByUserId: reviewerId,
      reviewedAt: NOW,
      reviewedByUserId: reviewerId,
      publishedAt: options.publicationStatus === 'draft' ? null : NOW,
      closesAt: new Date('2026-06-30T22:59:00.000Z'),
      deadlineTimezone: 'Africa/Lagos',
    })
    .returning({ id: opportunities.id, slug: opportunities.slug });

  if (!row) throw new Error('fixture opportunity was not created');

  if (options.withRequirements !== false) {
    await db.insert(eligibilityRequirements).values([
      {
        opportunityId: row.id,
        kind: 'required_document',
        label: 'Audited accounts',
        description: 'Last two financial years.',
        isMandatory: true,
        sortOrder: 1,
      },
      {
        opportunityId: row.id,
        kind: 'project_requirement',
        label: 'Describe your project',
        description: 'Tell the provider what the funding will do.',
        isMandatory: true,
        sortOrder: 2,
      },
      {
        opportunityId: row.id,
        kind: 'sector',
        label: 'Not open to for-profit entities',
        isMandatory: false,
        isExclusion: true,
        sortOrder: 3,
      },
    ]);
  }

  return row;
}

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(tmpdir(), 'caravan-documents-'));
  process.env.DOCUMENT_STORAGE_DIR = storageDir;
  const created = await createTestDatabase();
  client = created.client;
  db = created.db;

  const reviewer = await createUser('Fixture Reviewer');
  reviewerId = reviewer.id;
});

afterAll(async () => {
  await client?.close();
  if (storageDir) await rm(storageDir, { recursive: true, force: true });
  delete process.env.DOCUMENT_STORAGE_DIR;
});

describe('application workspace', () => {
  it('builds the checklist from the record’s stated requirements only', async () => {
    const user = await createUser();
    await giveProfile(user.id);
    const actor = await actorFor(user.id);
    const opportunity = await publishedOpportunity();

    const result = await createApplication(db, {
      actor,
      opportunitySlug: opportunity.slug,
      now: NOW,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const detail = await loadApplicationDetail(db, {
      actor,
      applicationId: result.applicationId,
      now: NOW,
    });
    if (!detail) throw new Error('detail was not loaded');

    expect(detail.checklist.map((item) => item.title)).toEqual([
      'Audited accounts',
      'Describe your project',
    ]);
    expect(detail.checklist.every((item) => item.source === 'opportunity_requirement')).toBe(true);
    // The exclusion is a rule about who must not apply, not a task.
    expect(detail.checklist.some((item) => item.title.includes('for-profit'))).toBe(false);
    expect(detail.progress).toMatchObject({ total: 2, done: 0, mandatoryOutstanding: 2 });
  });

  it('refuses a second active application for the same opportunity', async () => {
    const user = await createUser();
    await giveProfile(user.id);
    const actor = await actorFor(user.id);
    const opportunity = await publishedOpportunity();

    const first = await createApplication(db, {
      actor,
      opportunitySlug: opportunity.slug,
      now: NOW,
    });
    expect(first.ok).toBe(true);

    const second = await createApplication(db, {
      actor,
      opportunitySlug: opportunity.slug,
      now: NOW,
    });
    expect(second).toMatchObject({ ok: false, code: 'duplicate' });
  });

  it('refuses an application from a record that is not published and verified', async () => {
    const user = await createUser();
    await giveProfile(user.id);
    const actor = await actorFor(user.id);
    const draft = await publishedOpportunity({ publicationStatus: 'draft' });

    const result = await createApplication(db, { actor, opportunitySlug: draft.slug, now: NOW });
    expect(result).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('refuses an application without a profile', async () => {
    const user = await createUser();
    const actor = await actorFor(user.id);
    const opportunity = await publishedOpportunity();

    const result = await createApplication(db, {
      actor,
      opportunitySlug: opportunity.slug,
      now: NOW,
    });
    expect(result).toMatchObject({ ok: false, code: 'no_profile' });
  });

  it('requires the applicant’s own evidence before recording a submission', async () => {
    const user = await createUser();
    await giveProfile(user.id);
    const actor = await actorFor(user.id);
    const opportunity = await publishedOpportunity();
    const created = await createApplication(db, {
      actor,
      opportunitySlug: opportunity.slug,
      now: NOW,
    });
    if (!created.ok) throw new Error('fixture application failed');

    const withoutEvidence = await updateApplicationStatus(db, {
      actor,
      applicationId: created.applicationId,
      to: 'submitted',
      now: NOW,
    });
    expect(withoutEvidence).toMatchObject({ ok: false, code: 'evidence_required' });

    const recorded = await updateApplicationStatus(db, {
      actor,
      applicationId: created.applicationId,
      to: 'submitted',
      submittedOn: '2026-03-30',
      reference: 'PROV-2026-0042',
      now: NOW,
    });
    expect(recorded.ok).toBe(true);

    const detail = await loadApplicationDetail(db, {
      actor,
      applicationId: created.applicationId,
      now: NOW,
    });
    expect(detail?.application.status).toBe('submitted');
    expect(detail?.application.externalReference).toBe('PROV-2026-0042');
    expect(detail?.application.submittedAt?.toISOString()).toBe('2026-03-30T00:00:00.000Z');

    const audit = await db
      .select({ action: auditEvents.action })
      .from(auditEvents)
      .where(eq(auditEvents.entityId, created.applicationId));
    expect(audit.map((row) => row.action)).toContain('application.status_changed');
  });

  it('tracks checklist progress and keeps applicant tasks separate', async () => {
    const user = await createUser();
    await giveProfile(user.id);
    const actor = await actorFor(user.id);
    const opportunity = await publishedOpportunity();
    const created = await createApplication(db, {
      actor,
      opportunitySlug: opportunity.slug,
      now: NOW,
    });
    if (!created.ok) throw new Error('fixture application failed');

    let detail = await loadApplicationDetail(db, {
      actor,
      applicationId: created.applicationId,
      now: NOW,
    });
    const first = detail!.checklist[0]!;

    await updateChecklistItem(db, {
      actor,
      applicationId: created.applicationId,
      itemId: first.id,
      isDone: true,
      response: null,
      now: NOW,
    });
    await addApplicantTask(db, {
      actor,
      applicationId: created.applicationId,
      title: 'Call the programme office',
      detail: null,
      now: NOW,
    });

    detail = await loadApplicationDetail(db, {
      actor,
      applicationId: created.applicationId,
      now: NOW,
    });

    expect(detail!.progress).toMatchObject({ total: 3, done: 1, percent: 33 });
    const task = detail!.checklist.find((item) => item.source === 'applicant_task');
    expect(task?.isMandatory).toBe(false);
  });

  it('surfaces requirements added to the record after the application started', async () => {
    const user = await createUser();
    await giveProfile(user.id);
    const actor = await actorFor(user.id);
    const opportunity = await publishedOpportunity();
    const created = await createApplication(db, {
      actor,
      opportunitySlug: opportunity.slug,
      now: NOW,
    });
    if (!created.ok) throw new Error('fixture application failed');

    await db.insert(eligibilityRequirements).values({
      opportunityId: opportunity.id,
      kind: 'certification',
      label: 'Tax clearance certificate',
      isMandatory: true,
      sortOrder: 10,
    });

    let detail = await loadApplicationDetail(db, {
      actor,
      applicationId: created.applicationId,
      now: NOW,
    });
    expect(detail!.missing.map((requirement) => requirement.label)).toEqual([
      'Tax clearance certificate',
    ]);

    await addMissingRequirements(db, { actor, applicationId: created.applicationId, now: NOW });

    detail = await loadApplicationDetail(db, {
      actor,
      applicationId: created.applicationId,
      now: NOW,
    });
    expect(detail!.missing).toEqual([]);
    expect(detail!.progress.total).toBe(3);
  });

  it('never exposes another applicant’s application', async () => {
    const owner = await createUser();
    await giveProfile(owner.id);
    const ownerActor = await actorFor(owner.id);
    const opportunity = await publishedOpportunity();
    const created = await createApplication(db, {
      actor: ownerActor,
      opportunitySlug: opportunity.slug,
      now: NOW,
    });
    if (!created.ok) throw new Error('fixture application failed');

    const stranger = await createUser('Stranger');
    await giveProfile(stranger.id);
    const strangerActor = await actorFor(stranger.id);

    expect(await findAccessibleApplication(db, strangerActor, created.applicationId)).toBeNull();
    expect(
      await loadApplicationDetail(db, {
        actor: strangerActor,
        applicationId: created.applicationId,
        now: NOW,
      }),
    ).toBeNull();

    const list = await listApplications(db, { actor: strangerActor });
    expect(list).toEqual([]);
  });

  it('scopes organisation applications to members holding the permission', async () => {
    const owner = await createUser('Org Owner');
    const [organisation] = await db
      .insert(organisations)
      .values({
        name: 'Workspace Org',
        slug: slug('workspace-org'),
        type: 'sme',
        countryCode: 'NG',
        createdByUserId: owner.id,
      })
      .returning({ id: organisations.id });
    if (!organisation) throw new Error('fixture organisation was not created');

    await db.insert(organisationMembers).values({
      organisationId: organisation.id,
      userId: owner.id,
      role: 'owner',
      status: 'active',
      joinedAt: NOW,
    });
    await giveProfile(owner.id, organisation.id);

    const ownerActor = await actorFor(owner.id);
    const opportunity = await publishedOpportunity();
    const created = await createApplication(db, {
      actor: ownerActor,
      opportunitySlug: opportunity.slug,
      organisationId: organisation.id,
      now: NOW,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const member = await createUser('Plain Member');
    await db.insert(organisationMembers).values({
      organisationId: organisation.id,
      userId: member.id,
      role: 'member',
      status: 'active',
      joinedAt: NOW,
    });
    const memberActor = await actorFor(member.id);

    // A plain member has no application permission, so the record stays invisible.
    expect(await findAccessibleApplication(db, memberActor, created.applicationId)).toBeNull();

    const outsider = await createUser('Outsider');
    const outsiderActor = await actorFor(outsider.id);
    expect(await findAccessibleApplication(db, outsiderActor, created.applicationId)).toBeNull();
  });

  it('deletes an application, its documents and keeps an audit trail', async () => {
    const user = await createUser();
    await giveProfile(user.id);
    const actor = await actorFor(user.id);
    const opportunity = await publishedOpportunity();
    const created = await createApplication(db, {
      actor,
      opportunitySlug: opportunity.slug,
      now: NOW,
    });
    if (!created.ok) throw new Error('fixture application failed');

    const upload = await uploadDocument(db, {
      actor,
      fileName: 'accounts.pdf',
      declaredMime: 'application/pdf',
      bytes: PDF,
      category: 'financial',
      description: 'Audited accounts',
      applicationId: created.applicationId,
      now: NOW,
    });
    expect(upload.ok).toBe(true);

    const removed = await deleteApplication(db, {
      actor,
      applicationId: created.applicationId,
      now: NOW,
    });
    expect(removed.ok).toBe(true);
    expect(await findAccessibleApplication(db, actor, created.applicationId)).toBeNull();

    const audit = await db
      .select({ action: auditEvents.action })
      .from(auditEvents)
      .where(eq(auditEvents.entityId, created.applicationId));
    expect(audit.map((row) => row.action)).toContain('application.deleted');
  });
});

describe('document storage', () => {
  async function ownedApplication() {
    const user = await createUser();
    await giveProfile(user.id);
    const actor = await actorFor(user.id);
    const opportunity = await publishedOpportunity();
    const created = await createApplication(db, {
      actor,
      opportunitySlug: opportunity.slug,
      now: NOW,
    });
    if (!created.ok) throw new Error('fixture application failed');
    return { actor, applicationId: created.applicationId };
  }

  it('stores validated bytes and serves them only to the owner', async () => {
    const { actor, applicationId } = await ownedApplication();

    const upload = await uploadDocument(db, {
      actor,
      fileName: 'accounts.pdf',
      declaredMime: 'application/pdf',
      bytes: PDF,
      category: 'financial',
      description: null,
      applicationId,
      now: NOW,
    });
    if (!upload.ok) throw new Error(upload.message);

    const download = await readDocumentForDownload(db, {
      actor,
      documentId: upload.documentId,
    });
    expect(download.ok).toBe(true);
    if (download.ok) {
      expect(download.mimeType).toBe('application/pdf');
      expect(Array.from(download.bytes)).toEqual(Array.from(PDF));
    }

    const stranger = await createUser('Document Stranger');
    const strangerActor = await actorFor(stranger.id);
    const denied = await readDocumentForDownload(db, {
      actor: strangerActor,
      documentId: upload.documentId,
    });
    expect(denied).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('rejects a file whose content contradicts its extension', async () => {
    const { actor, applicationId } = await ownedApplication();

    const result = await uploadDocument(db, {
      actor,
      fileName: 'accounts.pdf',
      declaredMime: 'application/pdf',
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
      category: 'financial',
      description: null,
      applicationId,
      now: NOW,
    });

    expect(result).toMatchObject({ ok: false, code: 'type_mismatch' });
  });

  it('records a new version without losing the previous file', async () => {
    const { actor, applicationId } = await ownedApplication();

    const first = await uploadDocument(db, {
      actor,
      fileName: 'accounts.pdf',
      declaredMime: 'application/pdf',
      bytes: PDF,
      category: 'financial',
      description: null,
      applicationId,
      now: NOW,
    });
    if (!first.ok) throw new Error(first.message);

    const second = await uploadDocument(db, {
      actor,
      fileName: 'accounts-v2.pdf',
      declaredMime: 'application/pdf',
      bytes: PDF,
      category: 'financial',
      description: 'Corrected figures',
      applicationId,
      supersedesId: first.documentId,
      now: NOW,
    });
    if (!second.ok) throw new Error(second.message);

    const library = await listDocuments(db, { actor, applicationId });
    const versions = library.map((document) => document.version).sort();
    expect(versions).toEqual([1, 2]);
  });

  it('removes the stored bytes when a document is deleted', async () => {
    const { actor, applicationId } = await ownedApplication();

    const upload = await uploadDocument(db, {
      actor,
      fileName: 'proposal.pdf',
      declaredMime: 'application/pdf',
      bytes: PDF,
      category: 'technical_proposal',
      description: null,
      applicationId,
      now: NOW,
    });
    if (!upload.ok) throw new Error(upload.message);

    expect((await readDocumentForDownload(db, { actor, documentId: upload.documentId })).ok).toBe(
      true,
    );

    await deleteDocument(db, { actor, documentId: upload.documentId, now: NOW });

    expect((await readDocumentForDownload(db, { actor, documentId: upload.documentId })).ok).toBe(
      false,
    );
  });
});
