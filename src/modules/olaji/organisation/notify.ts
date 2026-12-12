import { eq } from 'drizzle-orm';
import { organisationSecuritySettings } from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { NOTIFICATION_TYPES, notify } from '@/modules/notifications/in-app';

/**
 * Tells an organisation's security contact that a finding names their
 * organisation.
 *
 * In-app only. There is no email, SMS or push sender in CARAVAN, and nothing
 * here may imply one: the notification says where to look, not that a message
 * left the platform. The body carries no finding detail — the console decides
 * what the reader may see, and a notification is not a place to leak it.
 *
 * The setting is the organisation's: with no contact, or with notifications
 * switched off, nothing is written.
 */
export async function notifyOrganisationOfFinding(
  db: Pick<AppDatabase, 'select' | 'insert'>,
  input: { organisationId: string; findingId: string; now?: Date },
): Promise<boolean> {
  const [settings] = await db
    .select({
      contactUserId: organisationSecuritySettings.contactUserId,
      notifyNewFindings: organisationSecuritySettings.notifyNewFindings,
    })
    .from(organisationSecuritySettings)
    .where(eq(organisationSecuritySettings.organisationId, input.organisationId))
    .limit(1);

  if (!settings?.contactUserId || !settings.notifyNewFindings) {
    return false;
  }

  await notify(db, {
    userId: settings.contactUserId,
    type: NOTIFICATION_TYPES.organisationSecurityFinding,
    title: 'A security finding was recorded about your organisation',
    body: 'Open the organisation security console to see what is visible to you. This notification is in-app only.',
    entityType: 'organisation_security',
    entityId: input.organisationId,
    now: input.now,
  });

  return true;
}
