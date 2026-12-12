import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import {
  applicantProfiles,
  countries,
  currencies,
  regions,
  type ApplicantProfile,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { recordAuditEvent } from '@/modules/audit/audit';
import {
  AuthorisationError,
  authorizeOrganisation,
  isActiveOrganisationMember,
  type Actor,
} from '@/modules/identity/permissions';
import { consumeRateLimit, RATE_LIMITS, retryAfterMessage } from '@/modules/identity/rate-limit';
import { profileFieldErrors, profileInputSchema, type ProfileInput } from './validation';

export type { ApplicantProfile };

export type ProfileFailure = {
  ok: false;
  code: 'validation' | 'forbidden' | 'rate_limited' | 'not_found';
  message: string;
  fieldErrors?: Record<string, string[]>;
};

export type ProfileResult = { ok: true; profile: ApplicantProfile } | ProfileFailure;

/** Fields the applicant can change; used to report what changed without logging values. */
const EDITABLE_FIELDS = [
  'applicantType',
  'countryCode',
  'regionCode',
  'legalStructure',
  'registrationStatus',
  'registrationTypes',
  'foundedYear',
  'businessStage',
  'sectors',
  'teamSize',
  'annualRevenueAmount',
  'annualRevenueCurrencyCode',
  'coFundingCapacityPercent',
  'educationLevel',
  'certifications',
  'projectThemes',
  'fundingPurpose',
  'ageYears',
  'matchingEnabled',
  'useFinancialsForMatching',
] as const satisfies readonly (keyof ApplicantProfile)[];

function scopeCondition(organisationId: string | null) {
  return organisationId === null
    ? isNull(applicantProfiles.organisationId)
    : eq(applicantProfiles.organisationId, organisationId);
}

/**
 * Loads the profile a viewer is allowed to see. A personal profile is only ever
 * returned to its owner; an organisation profile requires an active membership,
 * checked against the actor's database-loaded memberships.
 */
export async function loadProfile(
  db: AppDatabase,
  actor: Actor,
  organisationId: string | null,
): Promise<ApplicantProfile | null> {
  if (organisationId !== null && !isActiveOrganisationMember(actor, organisationId)) {
    throw new AuthorisationError();
  }

  // An organisation profile is shared: any active member may read it, and the
  // membership check above is the authorisation decision. A personal profile is
  // only ever the viewer's own.
  const [profile] = await db
    .select()
    .from(applicantProfiles)
    .where(
      organisationId === null
        ? and(eq(applicantProfiles.userId, actor.userId), isNull(applicantProfiles.organisationId))
        : scopeCondition(organisationId),
    )
    .limit(1);

  return profile ?? null;
}

/** Every profile the viewer can match against: their own plus their organisations'. */
export async function listProfilesForActor(
  db: AppDatabase,
  actor: Actor,
): Promise<ApplicantProfile[]> {
  const activeOrganisationIds = actor.memberships
    .filter((membership) => membership.status === 'active')
    .map((membership) => membership.organisationId);

  const rows = await db
    .select()
    .from(applicantProfiles)
    .where(
      or(
        and(eq(applicantProfiles.userId, actor.userId), isNull(applicantProfiles.organisationId)),
        activeOrganisationIds.length > 0
          ? inArray(applicantProfiles.organisationId, activeOrganisationIds)
          : undefined,
      ),
    );

  // The query is only a coarse filter; the permission decision stays in code.
  return rows.filter(
    (profile) =>
      (profile.organisationId === null && profile.userId === actor.userId) ||
      (profile.organisationId !== null && activeOrganisationIds.includes(profile.organisationId)),
  );
}

async function referenceErrors(
  db: AppDatabase,
  input: ProfileInput,
): Promise<Record<string, string[]>> {
  const fieldErrors: Record<string, string[]> = {};

  const [country] = await db
    .select({ code: countries.code })
    .from(countries)
    .where(eq(countries.code, input.countryCode))
    .limit(1);
  if (!country) {
    fieldErrors.countryCode = ['Choose a country from the list.'];
  }

  if (input.regionCode) {
    const [region] = await db
      .select({ code: regions.code })
      .from(regions)
      .where(eq(regions.code, input.regionCode))
      .limit(1);
    if (!region) {
      fieldErrors.regionCode = ['Choose a region from the list.'];
    }
  }

  if (input.annualRevenueCurrencyCode) {
    const [currency] = await db
      .select({ code: currencies.code })
      .from(currencies)
      .where(eq(currencies.code, input.annualRevenueCurrencyCode))
      .limit(1);
    if (!currency) {
      fieldErrors.annualRevenueCurrencyCode = ['Choose a currency from the list.'];
    }
  }

  return fieldErrors;
}

/**
 * Creates or updates the profile for one scope. Organisation profiles require
 * `org.update`, so a member cannot silently change what their organisation
 * presents to the matching engine.
 */
export async function saveProfile(
  db: AppDatabase,
  input: {
    actor: Actor;
    organisationId?: string | null;
    values: Record<string, string | undefined>;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<ProfileResult> {
  const organisationId = input.organisationId ?? null;
  const now = input.now ?? new Date();

  if (organisationId !== null) {
    authorizeOrganisation(input.actor, organisationId, 'org.update');
  }

  const limit = await consumeRateLimit(db, RATE_LIMITS.profileUpdate, input.actor.userId, {
    now,
    cleanupProbability: 0,
  });
  if (!limit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) };
  }

  const parsed = profileInputSchema.safeParse(input.values);
  if (!parsed.success) {
    return {
      ok: false,
      code: 'validation',
      message: 'Check the highlighted fields.',
      fieldErrors: profileFieldErrors(parsed.error),
    };
  }

  const value = parsed.data;

  const reference = await referenceErrors(db, value);
  if (Object.keys(reference).length > 0) {
    return {
      ok: false,
      code: 'validation',
      message: 'Check the highlighted fields.',
      fieldErrors: reference,
    };
  }

  const existing = await loadProfile(db, input.actor, organisationId);
  const values = {
    applicantType: value.applicantType,
    countryCode: value.countryCode,
    regionCode: value.regionCode,
    legalStructure: value.legalStructure,
    registrationStatus: value.registrationStatus,
    registrationTypes: value.registrationTypes,
    foundedYear: value.foundedYear,
    businessStage: value.businessStage,
    sectors: value.sectors,
    teamSize: value.teamSize,
    annualRevenueAmount: value.annualRevenueAmount,
    annualRevenueCurrencyCode: value.annualRevenueCurrencyCode,
    coFundingCapacityPercent: value.coFundingCapacityPercent,
    educationLevel: value.educationLevel,
    certifications: value.certifications,
    projectThemes: value.projectThemes,
    fundingPurpose: value.fundingPurpose,
    ageYears: value.ageYears,
    matchingEnabled: value.matchingEnabled,
    useFinancialsForMatching: value.useFinancialsForMatching,
    updatedAt: now,
  };

  const [saved] = existing
    ? await db
        .update(applicantProfiles)
        .set(values)
        .where(eq(applicantProfiles.id, existing.id))
        .returning()
    : await db
        .insert(applicantProfiles)
        .values({
          ...values,
          userId: input.actor.userId,
          organisationId,
          createdAt: now,
        })
        .returning();

  if (!saved) {
    return { ok: false, code: 'validation', message: 'The profile could not be saved.' };
  }

  const changedFields = existing
    ? EDITABLE_FIELDS.filter(
        (key) => JSON.stringify(existing[key] ?? null) !== JSON.stringify(saved[key] ?? null),
      )
    : [...EDITABLE_FIELDS];

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: existing ? 'profile.updated' : 'profile.created',
    entityType: 'applicant_profile',
    entityId: saved.id,
    organisationId,
    ipHash: input.ipHash ?? null,
    // Field names only: the values are the applicant's private information.
    metadata: { changedFields, matchingEnabled: saved.matchingEnabled },
  });

  return { ok: true, profile: saved };
}

export async function deleteProfile(
  db: AppDatabase,
  input: { actor: Actor; organisationId?: string | null; ipHash?: string | null },
): Promise<{ ok: true } | ProfileFailure> {
  const organisationId = input.organisationId ?? null;
  if (organisationId !== null) {
    authorizeOrganisation(input.actor, organisationId, 'org.update');
  }

  const existing = await loadProfile(db, input.actor, organisationId);
  if (!existing) {
    return { ok: false, code: 'not_found', message: 'No profile to delete.' };
  }

  await db.delete(applicantProfiles).where(eq(applicantProfiles.id, existing.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'profile.deleted',
    entityType: 'applicant_profile',
    entityId: existing.id,
    organisationId,
    ipHash: input.ipHash ?? null,
  });

  return { ok: true };
}

export type CompletenessField = {
  key: string;
  label: string;
  /** Weight, so core identity fields count more than optional extras. */
  weight: number;
  filled: boolean;
};

export function profileCompleteness(profile: ApplicantProfile): {
  percent: number;
  fields: CompletenessField[];
  missing: CompletenessField[];
} {
  const fields: CompletenessField[] = [
    {
      key: 'applicantType',
      label: 'Applicant type',
      weight: 2,
      filled: Boolean(profile.applicantType),
    },
    { key: 'countryCode', label: 'Country', weight: 2, filled: Boolean(profile.countryCode) },
    {
      key: 'registrationStatus',
      label: 'Registration status',
      weight: 2,
      filled: profile.registrationStatus !== 'unknown',
    },
    { key: 'sectors', label: 'Sectors', weight: 2, filled: profile.sectors.length > 0 },
    { key: 'foundedYear', label: 'Founding year', weight: 1, filled: profile.foundedYear !== null },
    {
      key: 'businessStage',
      label: 'Business stage',
      weight: 1,
      filled: profile.businessStage !== null,
    },
    { key: 'teamSize', label: 'Team size', weight: 1, filled: profile.teamSize !== null },
    {
      key: 'fundingPurpose',
      label: 'Funding purpose',
      weight: 2,
      filled: Boolean(profile.fundingPurpose),
    },
    {
      key: 'projectThemes',
      label: 'Project themes',
      weight: 1,
      filled: profile.projectThemes.length > 0,
    },
    {
      key: 'legalStructure',
      label: 'Legal structure',
      weight: 1,
      filled: Boolean(profile.legalStructure),
    },
    {
      key: 'registrationTypes',
      label: 'Registration types',
      weight: 1,
      filled: profile.registrationTypes.length > 0,
    },
    {
      key: 'coFundingCapacityPercent',
      label: 'Co-funding capacity',
      weight: 1,
      filled: profile.coFundingCapacityPercent !== null,
    },
    {
      key: 'certifications',
      label: 'Certifications',
      weight: 1,
      filled: profile.certifications.length > 0,
    },
    {
      key: 'educationLevel',
      label: 'Education level',
      weight: 1,
      filled: Boolean(profile.educationLevel),
    },
    {
      key: 'annualRevenueAmount',
      label: 'Annual revenue',
      weight: 1,
      filled: profile.annualRevenueAmount !== null,
    },
  ];

  const total = fields.reduce((sum, field) => sum + field.weight, 0);
  const filled = fields.reduce((sum, field) => sum + (field.filled ? field.weight : 0), 0);

  return {
    percent: Math.round((filled / total) * 100),
    fields,
    missing: fields.filter((field) => !field.filled),
  };
}
