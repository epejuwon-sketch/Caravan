import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { organisationMembers, organisationSecuritySettings, users } from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { recordAuditEvent } from '@/modules/audit/audit';
import type { Actor } from '@/modules/identity/permissions';
import { assertOrganisationSecurityManage, assertOrganisationSecurityRead } from './access';

/**
 * The organisation's security preferences.
 *
 * These settings can only narrow what the organisation's own members see, and
 * none of them can change a platform control: there is no policy, threshold,
 * retention or channel here. A setting that could weaken a control is a setting
 * an organisation must not have, so the shape is closed and validated rather
 * than free-form.
 */

export type OrganisationSecurityDetail = 'summary' | 'detailed';

export type OrganisationSecuritySettingsView = {
  contactUserId: string | null;
  contactName: string | null;
  notifyNewFindings: boolean;
  memberDetail: OrganisationSecurityDetail;
  updatedAt: Date | null;
  /** True when no row exists yet and the defaults are being reported. */
  isDefault: boolean;
};

const DEFAULTS = {
  notifyNewFindings: true,
  memberDetail: 'summary' as OrganisationSecurityDetail,
};

export const organisationSecuritySettingsSchema = z.object({
  contactUserId: z.string().uuid().nullable(),
  notifyNewFindings: z.boolean(),
  memberDetail: z.enum(['summary', 'detailed']),
});

export type OrganisationSecuritySettingsInput = z.infer<typeof organisationSecuritySettingsSchema>;

export async function loadOrganisationSecuritySettings(
  db: AppDatabase,
  input: { actor: Actor; organisationId: string },
): Promise<OrganisationSecuritySettingsView> {
  assertOrganisationSecurityRead(input.actor, input.organisationId);

  const [row] = await db
    .select({
      contactUserId: organisationSecuritySettings.contactUserId,
      notifyNewFindings: organisationSecuritySettings.notifyNewFindings,
      memberDetail: organisationSecuritySettings.memberDetail,
      updatedAt: organisationSecuritySettings.updatedAt,
      contactName: users.displayName,
    })
    .from(organisationSecuritySettings)
    .leftJoin(users, eq(users.id, organisationSecuritySettings.contactUserId))
    .where(eq(organisationSecuritySettings.organisationId, input.organisationId))
    .limit(1);

  if (!row) {
    return {
      contactUserId: null,
      contactName: null,
      notifyNewFindings: DEFAULTS.notifyNewFindings,
      memberDetail: DEFAULTS.memberDetail,
      updatedAt: null,
      isDefault: true,
    };
  }

  return {
    contactUserId: row.contactUserId,
    contactName: row.contactName,
    notifyNewFindings: row.notifyNewFindings,
    memberDetail: row.memberDetail === 'detailed' ? 'detailed' : 'summary',
    updatedAt: row.updatedAt,
    isDefault: false,
  };
}

export type UpdateSettingsResult =
  | { ok: true; changed: boolean }
  | { ok: false; code: 'invalid_contact' | 'invalid_input'; message: string };

/**
 * Writes the preferences, one row per organisation.
 *
 * The contact must be an active member of *this* organisation, checked against
 * the membership table rather than against a request value, so an organisation
 * cannot point its security contact at somebody else's account.
 */
export async function updateOrganisationSecuritySettings(
  db: AppDatabase,
  input: {
    actor: Actor;
    organisationId: string;
    values: {
      contactUserId: string | null;
      notifyNewFindings: boolean;
      memberDetail: string;
    };
    ipHash?: string | null;
    now?: Date;
  },
): Promise<UpdateSettingsResult> {
  assertOrganisationSecurityManage(input.actor, input.organisationId);

  const parsed = organisationSecuritySettingsSchema.safeParse(input.values);
  if (!parsed.success) {
    return {
      ok: false,
      code: 'invalid_input',
      message: 'Those security preferences are not valid.',
    };
  }

  if (parsed.data.contactUserId) {
    const [membership] = await db
      .select({ id: organisationMembers.id })
      .from(organisationMembers)
      .where(
        and(
          eq(organisationMembers.organisationId, input.organisationId),
          eq(organisationMembers.userId, parsed.data.contactUserId),
          eq(organisationMembers.status, 'active'),
        ),
      )
      .limit(1);

    if (!membership) {
      return {
        ok: false,
        code: 'invalid_contact',
        message: 'The security contact must be an active member of this organisation.',
      };
    }
  }

  const now = input.now ?? new Date();

  return db.transaction(async (tx) => {
    const [previous] = await tx
      .select({
        contactUserId: organisationSecuritySettings.contactUserId,
        notifyNewFindings: organisationSecuritySettings.notifyNewFindings,
        memberDetail: organisationSecuritySettings.memberDetail,
      })
      .from(organisationSecuritySettings)
      .where(eq(organisationSecuritySettings.organisationId, input.organisationId))
      .limit(1);

    await tx
      .insert(organisationSecuritySettings)
      .values({
        organisationId: input.organisationId,
        contactUserId: parsed.data.contactUserId,
        notifyNewFindings: parsed.data.notifyNewFindings,
        memberDetail: parsed.data.memberDetail,
        updatedAt: now,
        updatedByUserId: input.actor.userId,
      })
      .onConflictDoUpdate({
        target: organisationSecuritySettings.organisationId,
        set: {
          contactUserId: parsed.data.contactUserId,
          notifyNewFindings: parsed.data.notifyNewFindings,
          memberDetail: parsed.data.memberDetail,
          updatedAt: now,
          updatedByUserId: input.actor.userId,
        },
      });

    const before = {
      contactUserId: previous?.contactUserId ?? null,
      notifyNewFindings: previous?.notifyNewFindings ?? DEFAULTS.notifyNewFindings,
      memberDetail: previous?.memberDetail ?? DEFAULTS.memberDetail,
    };

    const changed =
      before.contactUserId !== parsed.data.contactUserId ||
      before.notifyNewFindings !== parsed.data.notifyNewFindings ||
      before.memberDetail !== parsed.data.memberDetail;

    await recordAuditEvent(tx, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'organisation.security_settings.updated',
      entityType: 'organisation',
      entityId: input.organisationId,
      organisationId: input.organisationId,
      ipHash: input.ipHash ?? null,
      metadata: {
        changed,
        previous: before,
        next: parsed.data,
      },
    });

    return { ok: true, changed };
  });
}
