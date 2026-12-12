/**
 * Claim-page guard.
 *
 * A provider account is created by the claim itself, so the verification page has to
 * open for a provider-capable organisation that has no account yet. Every other
 * provider page keeps using `loadProviderPage`, which requires the account.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { canOrganisation, getOrganisationRole, type Actor } from '@/modules/identity/permissions';
import type { OrganisationMemberRole } from '@/server/db/schema/enums';
import { organisations, providerAccounts } from '@/server/db/schema';
import { getDb } from '@/server/db/client';
import type { AppDatabase } from '@/server/db/types';
import { PROVIDER_ORGANISATION_TYPES, type ProviderAccount } from './access';

export type ProviderClaimPage =
  | { kind: 'unconfigured' }
  | { kind: 'anonymous' }
  | { kind: 'not_found' }
  | {
      kind: 'ok';
      db: AppDatabase;
      actor: Actor;
      csrfToken: string;
      organisation: { id: string; name: string; slug: string; type: string };
      role: OrganisationMemberRole;
      account: ProviderAccount | null;
    };

export async function loadProviderClaimPage(slug: string): Promise<ProviderClaimPage> {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return { kind: 'unconfigured' };
  if (viewer.status === 'anonymous') return { kind: 'anonymous' };

  const db = getDb();
  const [row] = await db
    .select({
      id: organisations.id,
      name: organisations.name,
      slug: organisations.slug,
      type: organisations.type,
      account: providerAccounts,
    })
    .from(organisations)
    .leftJoin(providerAccounts, eq(providerAccounts.organisationId, organisations.id))
    .where(and(eq(organisations.slug, slug), isNull(organisations.deletedAt)))
    .limit(1);

  if (!row) return { kind: 'not_found' };

  const role = getOrganisationRole(viewer.context.actor, row.id);
  if (!role || !canOrganisation(role, 'provider.verification.submit')) return { kind: 'not_found' };

  // An organisation that already holds an account is a provider; the type check only
  // decides whether a new claim may be started.
  if (!row.account && !PROVIDER_ORGANISATION_TYPES.includes(row.type)) return { kind: 'not_found' };

  return {
    kind: 'ok',
    db,
    actor: viewer.context.actor,
    csrfToken: await getCsrfToken(),
    organisation: { id: row.id, name: row.name, slug: row.slug, type: row.type },
    role,
    account: row.account,
  };
}
