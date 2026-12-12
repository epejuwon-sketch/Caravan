/**
 * Shared page guard for the provider portal.
 *
 * Pages call this once and then handle the three non-ok states. The provider
 * context is resolved against the database on every request, so a URL slug never
 * grants access on its own.
 */
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import type { Permission } from '@/modules/identity/permissions';
import { getDb } from '@/server/db/client';
import type { AppDatabase } from '@/server/db/types';
import { getProviderContext, type ProviderContext } from './access';

export type ProviderPageAccess =
  | { kind: 'unconfigured' }
  | { kind: 'anonymous' }
  | { kind: 'not_found' }
  | {
      kind: 'ok';
      db: AppDatabase;
      context: ProviderContext;
      csrfToken: string;
      actor: Parameters<typeof getProviderContext>[1];
    };

export async function loadProviderPage(
  slug: string,
  permission: Permission = 'provider.read',
): Promise<ProviderPageAccess> {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return { kind: 'unconfigured' };
  if (viewer.status === 'anonymous') return { kind: 'anonymous' };

  const db = getDb();
  const context = await getProviderContext(db, viewer.context.actor, slug, permission);
  if (!context) return { kind: 'not_found' };

  return {
    kind: 'ok',
    db,
    context,
    csrfToken: await getCsrfToken(),
    actor: viewer.context.actor,
  };
}
