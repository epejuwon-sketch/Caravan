import Link from 'next/link';
import { StartApplicationForm } from '@/components/workspace/forms';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { AuthorisationError } from '@/modules/identity/permissions';
import { applicationScopes } from '@/modules/workspace/applications';
import { getDb } from '@/server/db/client';
import { organisations } from '@/server/db/schema';
import { asc, inArray } from 'drizzle-orm';

/**
 * Entry point from a published record into the workspace. It only offers the
 * profiles the viewer can actually use: their own, and organisations where they
 * hold `org.applications.manage`.
 */
export async function StartApplicationPanel({ slug }: { slug: string }) {
  const viewer = await loadViewer();

  if (viewer.status === 'unconfigured') {
    return (
      <p className="text-xs text-muted">
        The application workspace needs a configured database. This environment has none.
      </p>
    );
  }

  if (viewer.status === 'anonymous') {
    return (
      <div className="space-y-2">
        <p className="text-xs text-muted">
          <Link href={`/sign-in?next=/opportunities/${slug}`} className="text-gold-300">
            Sign in
          </Link>{' '}
          to prepare an application with a checklist and documents.
        </p>
      </div>
    );
  }

  const db = getDb();
  const csrfToken = await getCsrfToken();

  let scopes;
  try {
    scopes = await applicationScopes(db, viewer.context.actor);
  } catch (error) {
    if (!(error instanceof AuthorisationError)) throw error;
    scopes = { hasPersonalProfile: false, organisationProfiles: [] };
  }

  const organisationIds = scopes.organisationProfiles
    .map((profile) => profile.organisationId)
    .filter((id): id is string => Boolean(id));

  const organisationRows =
    organisationIds.length > 0
      ? await db
          .select({ id: organisations.id, name: organisations.name })
          .from(organisations)
          .where(inArray(organisations.id, organisationIds))
          .orderBy(asc(organisations.name))
      : [];

  return (
    <StartApplicationForm
      csrfToken={csrfToken}
      opportunitySlug={slug}
      scopes={{ personal: scopes.hasPersonalProfile, organisations: organisationRows }}
    />
  );
}
