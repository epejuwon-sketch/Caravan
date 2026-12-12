/**
 * Provider programme management.
 *
 * Programmes are ordinary `opportunities` rows with an `owner_organisation_id`.
 * This module adds the provider-scoped guards; it does not add a second
 * publication path. A provider can create, edit, submit and withdraw, but only
 * platform staff can verify the source and publish — the same lifecycle every
 * ingested record goes through.
 */
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  applications,
  eligibilityRequirements,
  opportunities,
  opportunityRevisions,
  opportunitySources,
} from '@/server/db/schema';
import type { PublicationStatus } from '@/server/db/schema/enums';
import { canOrganisation, type Actor } from '@/modules/identity/permissions';
import { consumeRateLimit, RATE_LIMITS, retryAfterMessage } from '@/modules/identity/rate-limit';
import { recordAuditEvent } from '@/modules/audit/audit';
import { recordOpportunityRevision } from '@/modules/opportunities/revisions';
import { isEditable, nextStatus } from '@/modules/opportunities/lifecycle';
import {
  blockersFor,
  normaliseOpportunityValues,
  referenceErrors,
  toColumnValues,
  uniqueOpportunitySlug,
} from '@/modules/opportunities/admin-service';
import {
  eligibilityRequirementsSchema,
  isStaffOnlyBlocker,
  opportunityInputSchema,
  publishBlockers,
} from '@/modules/opportunities/validation';
import { getProviderContext, isVerifiedProvider, type ProviderContext } from './access';

export type ProgrammeFailure = {
  ok: false;
  code: string;
  message: string;
  fieldErrors?: Record<string, string[]>;
  blockers?: string[];
};

export type ProgrammeResult = { ok: true; id: string; slug: string; notice?: string };

async function requireProvider(
  db: AppDatabase,
  actor: Actor,
  organisationSlug: string,
  permission: 'provider.programmes.manage' | 'provider.programmes.submit',
): Promise<ProviderContext | ProgrammeFailure> {
  const context = await getProviderContext(db, actor, organisationSlug, permission);
  if (!context) {
    return {
      ok: false,
      code: 'not_found',
      message: 'That provider account does not exist, or you do not have access to it.',
    };
  }
  return context;
}

function isFailure(value: ProviderContext | ProgrammeFailure): value is ProgrammeFailure {
  return (value as ProgrammeFailure).ok === false;
}

/** Provider programmes must carry the provider's own source for provenance. */
async function defaultSourceId(db: AppDatabase, providerId: string): Promise<string | null> {
  const [row] = await db
    .select({ id: opportunitySources.id })
    .from(opportunitySources)
    .where(
      and(eq(opportunitySources.providerId, providerId), eq(opportunitySources.isActive, true)),
    )
    .orderBy(asc(opportunitySources.createdAt))
    .limit(1);
  return row?.id ?? null;
}

export async function createProviderProgramme(
  db: AppDatabase,
  input: {
    actor: Actor;
    organisationSlug: string;
    values: Record<string, unknown>;
    now?: Date;
    ipHash?: string | null;
  },
): Promise<ProgrammeResult | ProgrammeFailure> {
  const context = await requireProvider(
    db,
    input.actor,
    input.organisationSlug,
    'provider.programmes.manage',
  );
  if (isFailure(context)) return context;

  const now = input.now ?? new Date();
  const limit = await consumeRateLimit(
    db,
    RATE_LIMITS.providerWrite,
    `organisation:${context.organisation.id}`,
    { now },
  );
  if (!limit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) };
  }

  // The provider's own identity always wins over anything in the form.
  const raw = {
    ...normaliseOpportunityValues(input.values),
    providerId: context.provider.id,
    sourceId: await defaultSourceId(db, context.provider.id),
  };

  const parsed = opportunityInputSchema.safeParse(raw);
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? 'form');
      fieldErrors[key] = [...(fieldErrors[key] ?? []), issue.message];
    }
    return { ok: false, code: 'validation', message: 'Check the highlighted fields.', fieldErrors };
  }

  const referenceIssues = await referenceErrors(db, parsed.data);
  if (Object.keys(referenceIssues).length > 0) {
    return {
      ok: false,
      code: 'validation',
      message: 'Check the highlighted fields.',
      fieldErrors: referenceIssues,
    };
  }

  const slug = await uniqueOpportunitySlug(db, parsed.data.slug);
  const values = toColumnValues({ ...parsed.data, slug });

  const [row] = await db
    .insert(opportunities)
    .values({
      ...values,
      ownerOrganisationId: context.organisation.id,
      publicationStatus: 'draft',
      verificationStatus: 'unverified',
      createdByUserId: input.actor.userId,
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: opportunities.id, slug: opportunities.slug });

  if (!row) {
    return { ok: false, code: 'conflict', message: 'The programme could not be created.' };
  }

  await recordOpportunityRevision(db, {
    opportunityId: row.id,
    action: 'created',
    actorUserId: input.actor.userId,
    toStatus: 'draft',
    changedFields: ['title', 'fundingType', 'publicationStatus'],
    snapshot: { title: values.title, fundingType: values.fundingType, publicationStatus: 'draft' },
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'provider.programme.created',
    entityType: 'opportunity',
    entityId: row.id,
    organisationId: context.organisation.id,
    metadata: { slug: row.slug, fundingType: values.fundingType },
    ipHash: input.ipHash ?? null,
  });

  return {
    ok: true,
    id: row.id,
    slug: row.slug,
    notice: 'Draft saved. It is not visible publicly until platform staff verify and publish it.',
  };
}

type OwnedProgramme = { id: string; publicationStatus: PublicationStatus };

async function loadOwnedProgramme(
  db: AppDatabase,
  organisationId: string,
  opportunityId: string,
): Promise<OwnedProgramme | null> {
  const [row] = await db
    .select({ id: opportunities.id, publicationStatus: opportunities.publicationStatus })
    .from(opportunities)
    .where(
      and(
        eq(opportunities.id, opportunityId),
        eq(opportunities.ownerOrganisationId, organisationId),
        isNull(opportunities.deletedAt),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function updateProviderProgramme(
  db: AppDatabase,
  input: {
    actor: Actor;
    organisationSlug: string;
    opportunityId: string;
    values: Record<string, unknown>;
    now?: Date;
    ipHash?: string | null;
  },
): Promise<ProgrammeResult | ProgrammeFailure> {
  const context = await requireProvider(
    db,
    input.actor,
    input.organisationSlug,
    'provider.programmes.manage',
  );
  if (isFailure(context)) return context;

  const existing = await loadOwnedProgramme(db, context.organisation.id, input.opportunityId);
  if (!existing) return { ok: false, code: 'not_found', message: 'Programme not found.' };

  if (!isEditable(existing.publicationStatus)) {
    return {
      ok: false,
      code: 'conflict',
      message: `A ${existing.publicationStatus.replace(/_/g, ' ')} programme cannot be edited.`,
    };
  }

  const raw = {
    ...normaliseOpportunityValues(input.values),
    providerId: context.provider.id,
    sourceId: await defaultSourceId(db, context.provider.id),
  };
  const parsed = opportunityInputSchema.safeParse(raw);
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? 'form');
      fieldErrors[key] = [...(fieldErrors[key] ?? []), issue.message];
    }
    return { ok: false, code: 'validation', message: 'Check the highlighted fields.', fieldErrors };
  }

  const referenceIssues = await referenceErrors(db, parsed.data);
  if (Object.keys(referenceIssues).length > 0) {
    return {
      ok: false,
      code: 'validation',
      message: 'Check the highlighted fields.',
      fieldErrors: referenceIssues,
    };
  }

  const now = input.now ?? new Date();
  const slug = await uniqueOpportunitySlug(db, parsed.data.slug);
  const values = toColumnValues({ ...parsed.data, slug });

  await db
    .update(opportunities)
    .set({
      ...values,
      // An edit to a published or in-review programme returns it to review with
      // stale verification. The provider never keeps a public record it edited.
      publicationStatus:
        existing.publicationStatus === 'published' ? 'in_review' : existing.publicationStatus,
      verificationStatus: existing.publicationStatus === 'published' ? 'stale' : undefined,
      updatedAt: now,
    })
    .where(eq(opportunities.id, existing.id));

  await recordOpportunityRevision(db, {
    opportunityId: existing.id,
    action: 'updated',
    actorUserId: input.actor.userId,
    fromStatus: existing.publicationStatus,
    toStatus: existing.publicationStatus === 'published' ? 'in_review' : existing.publicationStatus,
    changedFields: ['title', 'fundingType', 'closesAt', 'officialUrl'],
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'provider.programme.updated',
    entityType: 'opportunity',
    entityId: existing.id,
    organisationId: context.organisation.id,
    metadata: { slug },
    ipHash: input.ipHash ?? null,
  });

  return {
    ok: true,
    id: existing.id,
    slug,
    notice:
      existing.publicationStatus === 'published'
        ? 'Saved. The edited programme is back in review and hidden until staff publish it again.'
        : 'Saved.',
  };
}

export async function setProviderProgrammeRequirements(
  db: AppDatabase,
  input: {
    actor: Actor;
    organisationSlug: string;
    opportunityId: string;
    requirements: unknown;
    now?: Date;
    ipHash?: string | null;
  },
): Promise<{ ok: true; count: number; notice?: string } | ProgrammeFailure> {
  const context = await requireProvider(
    db,
    input.actor,
    input.organisationSlug,
    'provider.programmes.manage',
  );
  if (isFailure(context)) return context;

  const existing = await loadOwnedProgramme(db, context.organisation.id, input.opportunityId);
  if (!existing) return { ok: false, code: 'not_found', message: 'Programme not found.' };
  if (!isEditable(existing.publicationStatus)) {
    return { ok: false, code: 'conflict', message: 'That programme can no longer be edited.' };
  }

  const parsed = eligibilityRequirementsSchema.safeParse(input.requirements);
  if (!parsed.success) {
    return {
      ok: false,
      code: 'validation',
      message: parsed.error.issues[0]?.message ?? 'Check the requirements.',
    };
  }

  const now = input.now ?? new Date();
  const rows = parsed.data.map((requirement, index) => ({
    opportunityId: existing.id,
    kind: requirement.kind,
    label: requirement.label,
    description: requirement.description ?? null,
    isMandatory: requirement.isMandatory,
    isExclusion: requirement.isExclusion,
    structured: requirement.structured ?? null,
    sortOrder: requirement.sortOrder ?? index,
    createdAt: now,
  }));

  await db.transaction(async (tx) => {
    await tx
      .delete(eligibilityRequirements)
      .where(eq(eligibilityRequirements.opportunityId, existing.id));
    if (rows.length > 0) await tx.insert(eligibilityRequirements).values(rows);
  });

  await recordOpportunityRevision(db, {
    opportunityId: existing.id,
    action: 'eligibility_updated',
    actorUserId: input.actor.userId,
    changedFields: ['eligibilityRequirements'],
    snapshot: { count: rows.length },
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'provider.programme.eligibility_updated',
    entityType: 'opportunity',
    entityId: existing.id,
    organisationId: context.organisation.id,
    metadata: { count: rows.length },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, count: rows.length };
}

export async function submitProviderProgramme(
  db: AppDatabase,
  input: {
    actor: Actor;
    organisationSlug: string;
    opportunityId: string;
    now?: Date;
    ipHash?: string | null;
  },
): Promise<{ ok: true; notice: string } | ProgrammeFailure> {
  const context = await requireProvider(
    db,
    input.actor,
    input.organisationSlug,
    'provider.programmes.submit',
  );
  if (isFailure(context)) return context;

  if (!isVerifiedProvider(context.account, input.now ?? new Date())) {
    return {
      ok: false,
      code: 'conflict',
      message:
        'Programmes can be submitted once the provider account is verified. You can keep editing drafts meanwhile.',
    };
  }

  const existing = await loadOwnedProgramme(db, context.organisation.id, input.opportunityId);
  if (!existing) return { ok: false, code: 'not_found', message: 'Programme not found.' };

  const target = nextStatus(existing.publicationStatus, 'submit');
  if (!target) {
    return {
      ok: false,
      code: 'conflict',
      message: `A ${existing.publicationStatus.replace(/_/g, ' ')} programme cannot be submitted.`,
    };
  }

  const [row] = await db
    .select()
    .from(opportunities)
    .where(eq(opportunities.id, existing.id))
    .limit(1);
  if (!row) return { ok: false, code: 'not_found', message: 'Programme not found.' };

  const [requirementRow] = await db
    .select({ id: eligibilityRequirements.id })
    .from(eligibilityRequirements)
    .where(eq(eligibilityRequirements.opportunityId, existing.id))
    .limit(1);

  // Report what is still missing before staff review, without pretending these
  // are the only checks that matter.
  const blockers = publishBlockers({
    title: row.title,
    officialUrl: row.officialUrl,
    verificationStatus: row.verificationStatus,
    lastVerifiedAt: row.lastVerifiedAt,
    sourceId: row.sourceId,
    summary: row.summary ?? '',
    applicantTypes: row.applicantTypes,
    eligibilityRequirementCount: requirementRow ? 1 : 0,
    closesAt: row.closesAt,
    revalidationDueAt: row.revalidationDueAt,
    currencyCode: row.currencyCode,
    amountMin: row.amountMin,
    amountMax: row.amountMax,
    amountFixed: row.amountFixed,
    now: input.now ?? new Date(),
  }).filter((blocker) => !isStaffOnlyBlocker(blocker));

  const now = input.now ?? new Date();

  await db
    .update(opportunities)
    .set({ publicationStatus: target, submittedAt: now, updatedAt: now })
    .where(eq(opportunities.id, existing.id));

  await recordOpportunityRevision(db, {
    opportunityId: existing.id,
    action: 'submitted',
    actorUserId: input.actor.userId,
    fromStatus: existing.publicationStatus,
    toStatus: target,
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'provider.programme.submitted',
    entityType: 'opportunity',
    entityId: existing.id,
    organisationId: context.organisation.id,
    metadata: { from: existing.publicationStatus, to: target },
    ipHash: input.ipHash ?? null,
  });

  return {
    ok: true,
    notice:
      blockers.length === 0
        ? 'Submitted for platform review. Publication still requires staff verification of the source.'
        : `Submitted for platform review. Staff will also check: ${blockers.join(' ')}`,
  };
}

export async function withdrawProviderProgramme(
  db: AppDatabase,
  input: {
    actor: Actor;
    organisationSlug: string;
    opportunityId: string;
    reason: string;
    now?: Date;
    ipHash?: string | null;
  },
): Promise<{ ok: true; notice: string } | ProgrammeFailure> {
  const context = await requireProvider(
    db,
    input.actor,
    input.organisationSlug,
    'provider.programmes.manage',
  );
  if (isFailure(context)) return context;

  const existing = await loadOwnedProgramme(db, context.organisation.id, input.opportunityId);
  if (!existing) return { ok: false, code: 'not_found', message: 'Programme not found.' };

  const reason = input.reason.trim();
  if (reason.length < 5) {
    return {
      ok: false,
      code: 'validation',
      message: 'Give a reason so the withdrawal can be audited.',
      fieldErrors: { reason: ['Add a short reason for the withdrawal.'] },
    };
  }

  const target = nextStatus(existing.publicationStatus, 'withdraw');
  if (!target) {
    return {
      ok: false,
      code: 'conflict',
      message: `A ${existing.publicationStatus.replace(/_/g, ' ')} programme cannot be withdrawn.`,
    };
  }

  const now = input.now ?? new Date();
  await db
    .update(opportunities)
    .set({
      publicationStatus: target,
      withdrawnAt: now,
      withdrawnReason: reason,
      updatedAt: now,
    })
    .where(eq(opportunities.id, existing.id));

  await recordOpportunityRevision(db, {
    opportunityId: existing.id,
    action: 'withdrawn',
    actorUserId: input.actor.userId,
    fromStatus: existing.publicationStatus,
    toStatus: target,
    note: reason,
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'provider.programme.withdrawn',
    entityType: 'opportunity',
    entityId: existing.id,
    organisationId: context.organisation.id,
    metadata: { reason },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, notice: 'Programme withdrawn. It is no longer listed publicly.' };
}

export type ProviderProgrammeSummary = {
  id: string;
  slug: string;
  title: string;
  fundingType: string;
  publicationStatus: PublicationStatus;
  verificationStatus: string;
  closesAt: Date | null;
  updatedAt: Date;
  submittedAt: Date | null;
  applicationCount: number;
};

export async function listProviderProgrammes(
  db: AppDatabase,
  input: { actor: Actor; organisationSlug: string },
): Promise<ProviderProgrammeSummary[]> {
  const context = await getProviderContext(
    db,
    input.actor,
    input.organisationSlug,
    'provider.read',
  );
  if (!context) return [];

  const rows = await db
    .select({
      id: opportunities.id,
      slug: opportunities.slug,
      title: opportunities.title,
      fundingType: opportunities.fundingType,
      publicationStatus: opportunities.publicationStatus,
      verificationStatus: opportunities.verificationStatus,
      closesAt: opportunities.closesAt,
      updatedAt: opportunities.updatedAt,
      submittedAt: opportunities.submittedAt,
    })
    .from(opportunities)
    .where(
      and(
        eq(opportunities.ownerOrganisationId, context.organisation.id),
        isNull(opportunities.deletedAt),
      ),
    )
    .orderBy(desc(opportunities.updatedAt));

  const summaries: ProviderProgrammeSummary[] = [];
  for (const row of rows) {
    const applicationRows = await db
      .select({ id: applications.id })
      .from(applications)
      .where(and(eq(applications.opportunityId, row.id), isNull(applications.deletedAt)));
    summaries.push({ ...row, applicationCount: applicationRows.length });
  }

  return summaries;
}

export async function getProviderProgramme(
  db: AppDatabase,
  input: { actor: Actor; organisationSlug: string; opportunityId: string },
) {
  const context = await getProviderContext(
    db,
    input.actor,
    input.organisationSlug,
    'provider.read',
  );
  if (!context) return null;

  const [row] = await db
    .select()
    .from(opportunities)
    .where(
      and(
        eq(opportunities.id, input.opportunityId),
        eq(opportunities.ownerOrganisationId, context.organisation.id),
        isNull(opportunities.deletedAt),
      ),
    )
    .limit(1);

  if (!row) return null;

  const requirements = await db
    .select()
    .from(eligibilityRequirements)
    .where(eq(eligibilityRequirements.opportunityId, row.id))
    .orderBy(asc(eligibilityRequirements.sortOrder));

  const revisions = await db
    .select()
    .from(opportunityRevisions)
    .where(eq(opportunityRevisions.opportunityId, row.id))
    .orderBy(desc(opportunityRevisions.createdAt))
    .limit(20);

  const applicationRows = await db
    .select({ id: applications.id })
    .from(applications)
    .where(and(eq(applications.opportunityId, row.id), isNull(applications.deletedAt)));

  const permissions = providerProgrammePermissions(context.role);

  return {
    context,
    programme: row,
    requirements,
    revisions,
    applicationCount: applicationRows.length,
    blockers: (await blockersFor(db, row)).filter((blocker) => !isStaffOnlyBlocker(blocker)),
    canEdit: permissions.canManage && EDITABLE_STATUSES.includes(row.publicationStatus),
  };
}

/** Statuses where the provider may still change the record. */
const EDITABLE_STATUSES: PublicationStatus[] = ['draft', 'rejected', 'in_review', 'published'];

/** Which lifecycle moves the provider may take from the current status. */
export function programmeActions(programme: {
  publicationStatus: PublicationStatus;
}): ('submit' | 'withdraw')[] {
  switch (programme.publicationStatus) {
    case 'draft':
    case 'rejected':
      return ['submit'];
    case 'in_review':
      return ['withdraw'];
    case 'published':
      return ['withdraw'];
    default:
      return [];
  }
}

export function providerProgrammePermissions(role: Parameters<typeof canOrganisation>[0]) {
  return {
    canManage: canOrganisation(role, 'provider.programmes.manage'),
    canSubmit: canOrganisation(role, 'provider.programmes.submit'),
  };
}

/** The provider's own sources, for the fixed provenance block in the form. */
export async function listProviderSources(
  db: AppDatabase,
  providerId: string,
): Promise<{ id: string; name: string }[]> {
  return db
    .select({ id: opportunitySources.id, name: opportunitySources.name })
    .from(opportunitySources)
    .where(
      and(eq(opportunitySources.providerId, providerId), eq(opportunitySources.isActive, true)),
    )
    .orderBy(asc(opportunitySources.createdAt));
}
