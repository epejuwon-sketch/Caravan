/**
 * Partner sharing.
 *
 * A grant is the only way one organisation sees another's record. Grants are
 * created by the owning organisation, are read-only for the partner, can expire
 * and can be revoked. Nothing here widens a partner's access to applicant data.
 */
import { and, asc, desc, eq, isNull, ne } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  applications,
  documents,
  opportunities,
  organisationMembers,
  organisations,
  partnerAccessGrants,
  users,
} from '@/server/db/schema';
import {
  authorizeOrganisation,
  canOrganisation,
  getOrganisationRole,
  type Actor,
} from '@/modules/identity/permissions';
import { recordAuditEvent } from '@/modules/audit/audit';
import { NOTIFICATION_TYPES, notifyMany } from '@/modules/notifications/in-app';
import { hasPartnerGrantForApplication } from './access';

/** Other organisations this one may share with. */
export async function listShareableOrganisations(
  db: AppDatabase,
  input: { actor: Actor; organisationId: string },
): Promise<{ id: string; name: string }[]> {
  authorizeOrganisation(input.actor, input.organisationId, 'org.read');

  return db
    .select({ id: organisations.id, name: organisations.name })
    .from(organisations)
    .where(and(isNull(organisations.deletedAt), ne(organisations.id, input.organisationId)))
    .orderBy(asc(organisations.name))
    .limit(200);
}

export type GrantOutcome =
  { ok: true; id: string; notice: string } | { ok: false; code: string; message: string };

export type GrantRow = {
  id: string;
  granteeName: string;
  granteeSlug: string;
  scope: 'opportunity' | 'application';
  targetTitle: string;
  note: string | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
};

/** Grants this organisation has made, newest first. */
export async function listGrantsGiven(
  db: AppDatabase,
  input: { actor: Actor; organisationId: string },
): Promise<GrantRow[]> {
  authorizeOrganisation(input.actor, input.organisationId, 'org.read');

  const rows = await db
    .select({
      grant: partnerAccessGrants,
      granteeName: organisations.name,
      granteeSlug: organisations.slug,
      opportunityTitle: opportunities.title,
      applicationId: applications.id,
    })
    .from(partnerAccessGrants)
    .innerJoin(organisations, eq(organisations.id, partnerAccessGrants.granteeOrganisationId))
    .leftJoin(opportunities, eq(opportunities.id, partnerAccessGrants.opportunityId))
    .leftJoin(applications, eq(applications.id, partnerAccessGrants.applicationId))
    .where(eq(partnerAccessGrants.grantorOrganisationId, input.organisationId))
    .orderBy(desc(partnerAccessGrants.createdAt));

  return rows.map((row) => ({
    id: row.grant.id,
    granteeName: row.granteeName,
    granteeSlug: row.granteeSlug,
    scope: row.grant.scope,
    targetTitle:
      row.grant.scope === 'opportunity'
        ? (row.opportunityTitle ?? 'Programme')
        : `Application ${row.applicationId?.slice(0, 8) ?? ''}`,
    note: row.grant.note,
    expiresAt: row.grant.expiresAt,
    revokedAt: row.grant.revokedAt,
    createdAt: row.grant.createdAt,
  }));
}

export async function createPartnerGrant(
  db: AppDatabase,
  input: {
    actor: Actor;
    organisationId: string;
    granteeOrganisationId: string;
    scope: 'opportunity' | 'application';
    targetId: string;
    note?: string | null;
    expiresAt?: Date | null;
    now?: Date;
    ipHash?: string | null;
  },
): Promise<GrantOutcome> {
  // An opportunity is only the owning provider's to share. An application may be
  // shared by the applicant's organisation or by the provider running the programme.
  if (input.scope === 'opportunity') {
    authorizeOrganisation(input.actor, input.organisationId, 'org.update');
  }

  if (input.granteeOrganisationId === input.organisationId) {
    return { ok: false, code: 'validation', message: 'Choose a different organisation.' };
  }

  const [grantee] = await db
    .select({ id: organisations.id, name: organisations.name })
    .from(organisations)
    .where(and(eq(organisations.id, input.granteeOrganisationId), isNull(organisations.deletedAt)))
    .limit(1);
  if (!grantee) return { ok: false, code: 'not_found', message: 'Organisation not found.' };

  const now = input.now ?? new Date();
  const note = input.note?.trim() || null;
  if (note && note.length > 2000) {
    return { ok: false, code: 'validation', message: 'Keep the note under 2000 characters.' };
  }

  let opportunityId: string | null = null;
  let applicationId: string | null = null;

  if (input.scope === 'opportunity') {
    const [row] = await db
      .select({ id: opportunities.id, ownerOrganisationId: opportunities.ownerOrganisationId })
      .from(opportunities)
      .where(and(eq(opportunities.id, input.targetId), isNull(opportunities.deletedAt)))
      .limit(1);
    if (!row) return { ok: false, code: 'not_found', message: 'Programme not found.' };
    if (row.ownerOrganisationId !== input.organisationId) {
      return { ok: false, code: 'not_found', message: 'Programme not found.' };
    }
    opportunityId = row.id;
  } else {
    const [row] = await db
      .select({
        id: applications.id,
        organisationId: applications.organisationId,
        programmeOwnerId: opportunities.ownerOrganisationId,
      })
      .from(applications)
      .innerJoin(opportunities, eq(opportunities.id, applications.opportunityId))
      .where(and(eq(applications.id, input.targetId), isNull(applications.deletedAt)))
      .limit(1);
    if (!row) return { ok: false, code: 'not_found', message: 'Application not found.' };

    if (row.organisationId === input.organisationId) {
      authorizeOrganisation(input.actor, input.organisationId, 'org.applications.manage');
    } else if (row.programmeOwnerId === input.organisationId) {
      authorizeOrganisation(input.actor, input.organisationId, 'provider.decisions.record');
    } else {
      return { ok: false, code: 'not_found', message: 'Application not found.' };
    }
    applicationId = row.id;
  }

  const [grant] = await db
    .insert(partnerAccessGrants)
    .values({
      grantorOrganisationId: input.organisationId,
      granteeOrganisationId: input.granteeOrganisationId,
      scope: input.scope,
      opportunityId,
      applicationId,
      grantedByUserId: input.actor.userId,
      note,
      expiresAt: input.expiresAt ?? null,
      createdAt: now,
    })
    .returning({ id: partnerAccessGrants.id });

  if (!grant) return { ok: false, code: 'conflict', message: 'The grant could not be created.' };

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'partner.grant.created',
    entityType: 'partner_access_grant',
    entityId: grant.id,
    organisationId: input.organisationId,
    metadata: { scope: input.scope, granteeOrganisationId: input.granteeOrganisationId },
    ipHash: input.ipHash ?? null,
  });

  const [grantor] = await db
    .select({ name: organisations.name })
    .from(organisations)
    .where(eq(organisations.id, input.organisationId))
    .limit(1);

  const members = await db
    .select({ userId: organisationMembers.userId, role: organisationMembers.role })
    .from(organisationMembers)
    .where(
      and(
        eq(organisationMembers.organisationId, grantee.id),
        eq(organisationMembers.status, 'active'),
      ),
    );

  await notifyMany(
    db,
    members
      .filter((member) => canOrganisation(member.role, 'partner.read'))
      .map((member) => member.userId),
    {
      type: NOTIFICATION_TYPES.partnerAccessGranted,
      title: 'An organisation shared a record with you',
      body: `${grantor?.name ?? 'An organisation'} granted read-only access to one ${input.scope}.`,
      entityType: 'partner_access_grant',
      entityId: grant.id,
      excludeUserId: input.actor.userId,
      now,
    },
  );

  return {
    ok: true,
    id: grant.id,
    notice: `Shared read-only with ${grantee.name}. They can see this record only.`,
  };
}

export async function revokePartnerGrant(
  db: AppDatabase,
  input: { actor: Actor; grantId: string; now?: Date; ipHash?: string | null },
): Promise<GrantOutcome> {
  const [grant] = await db
    .select()
    .from(partnerAccessGrants)
    .where(eq(partnerAccessGrants.id, input.grantId))
    .limit(1);

  if (!grant) return { ok: false, code: 'not_found', message: 'Grant not found.' };

  const role = getOrganisationRole(input.actor, grant.grantorOrganisationId);
  if (!role || !canOrganisation(role, 'org.applications.manage')) {
    return { ok: false, code: 'not_found', message: 'Grant not found.' };
  }

  const now = input.now ?? new Date();
  await db
    .update(partnerAccessGrants)
    .set({ revokedAt: now })
    .where(eq(partnerAccessGrants.id, grant.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'partner.grant.revoked',
    entityType: 'partner_access_grant',
    entityId: grant.id,
    organisationId: grant.grantorOrganisationId,
    metadata: { scope: grant.scope },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, id: grant.id, notice: 'Access revoked.' };
}

export type PartnerApplicationView = {
  applicationId: string;
  applicantName: string;
  status: string;
  opportunityTitle: string;
  submittedAt: Date | null;
  documents: { id: string; fileName: string; category: string; createdAt: Date }[];
};

/**
 * A partner's read-only view of an application explicitly shared with them.
 * No internal notes, no provider decisions and no applicant contact details.
 */
export async function loadPartnerApplication(
  db: AppDatabase,
  input: { actor: Actor; applicationId: string },
): Promise<PartnerApplicationView | null> {
  const allowed = await hasPartnerGrantForApplication(db, input.actor, input.applicationId);
  if (!allowed) return null;

  const [row] = await db
    .select({
      application: applications,
      opportunityTitle: opportunities.title,
      applicantName: users.displayName,
    })
    .from(applications)
    .innerJoin(opportunities, eq(opportunities.id, applications.opportunityId))
    .innerJoin(users, eq(users.id, applications.applicantUserId))
    .where(and(eq(applications.id, input.applicationId), isNull(applications.deletedAt)))
    .limit(1);

  if (!row) return null;

  const documentRows = await db
    .select({
      id: documents.id,
      fileName: documents.fileName,
      category: documents.category,
      createdAt: documents.createdAt,
    })
    .from(documents)
    .where(
      and(
        eq(documents.applicationId, row.application.id),
        isNull(documents.deletedAt),
        eq(documents.status, 'stored'),
      ),
    )
    .orderBy(asc(documents.createdAt));

  return {
    applicationId: row.application.id,
    applicantName: row.applicantName,
    status: row.application.status,
    opportunityTitle: row.opportunityTitle,
    submittedAt: row.application.submittedAt,
    documents: documentRows,
  };
}
