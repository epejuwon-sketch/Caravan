import { and, desc, eq } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import { auditEvents, users } from '@/server/db/schema';
import { authorizeOrganisation, type Actor } from '@/modules/identity/permissions';

export type OrganisationActivityRow = {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  createdAt: Date;
  actorName: string | null;
};

/**
 * The organisation's own audit trail. Metadata is not rendered: it can contain
 * field names and identifiers that belong to a wider security review, not an
 * everyday activity feed.
 */
export async function listOrganisationActivity(
  db: AppDatabase,
  input: { actor: Actor; organisationId: string; limit?: number },
): Promise<OrganisationActivityRow[]> {
  authorizeOrganisation(input.actor, input.organisationId, 'org.audit.read');

  return db
    .select({
      id: auditEvents.id,
      action: auditEvents.action,
      entityType: auditEvents.entityType,
      entityId: auditEvents.entityId,
      createdAt: auditEvents.createdAt,
      actorName: users.displayName,
    })
    .from(auditEvents)
    .leftJoin(users, eq(users.id, auditEvents.actorUserId))
    .where(and(eq(auditEvents.organisationId, input.organisationId)))
    .orderBy(desc(auditEvents.createdAt))
    .limit(Math.min(input.limit ?? 100, 200));
}
