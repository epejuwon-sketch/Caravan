import { and, eq, inArray } from 'drizzle-orm';
import { organisationMembers, organisations } from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import type { Actor } from '@/modules/identity/permissions';

/**
 * Resolves the organisations a notification may link to.
 *
 * The lookup is filtered by the viewer's *active* membership, so a notification
 * that names an organisation the reader has since left produces no link rather
 * than a link to a page that will refuse them. Nothing about the organisation is
 * returned except its slug.
 */
export async function resolveMemberOrganisationSlugs(
  db: AppDatabase,
  input: { actor: Actor; organisationIds: readonly string[] },
): Promise<Map<string, string>> {
  const ids = [...new Set(input.organisationIds)];
  if (ids.length === 0) return new Map();

  const rows = await db
    .select({ id: organisations.id, slug: organisations.slug })
    .from(organisations)
    .innerJoin(
      organisationMembers,
      and(
        eq(organisationMembers.organisationId, organisations.id),
        eq(organisationMembers.userId, input.actor.userId),
        eq(organisationMembers.status, 'active'),
      ),
    )
    .where(inArray(organisations.id, ids));

  return new Map(rows.map((row) => [row.id, row.slug]));
}
