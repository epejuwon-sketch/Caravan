import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { organisations, users } from '@/server/db/schema';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { IntegrationCreateForm, KillSwitchForm } from '@/components/admin/integration-forms';
import { EmptyState } from '@/components/empty-state';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { canPlatform } from '@/modules/identity/permissions';
import { CAPABILITIES, INTEGRATION_SCOPES } from '@/modules/integration/capabilities';
import {
  countLiveTokens,
  countPendingActions,
  deriveIntegrationStatus,
  getKillSwitch,
  listIntegrationClients,
} from '@/modules/integration/clients';
import { listProposedActions } from '@/modules/integration/proposed-actions';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Integrations' };
export const dynamic = 'force-dynamic';

export default async function AdminIntegrationsPage() {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return <ConfigurationNotice feature="Integrations" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/admin/integrations');

  if (!canPlatform(viewer.context.user.platformRole, 'platform.integrations.manage')) {
    return (
      <div className="container-page max-w-xl space-y-4 py-16">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-2xl text-cream">You do not have access</h1>
        <p className="text-sm text-muted">Integration management needs the platform owner role.</p>
        <Link
          href="/admin/opportunities"
          className="text-sm text-gold-300 underline-offset-4 hover:underline"
        >
          Back to administration
        </Link>
      </div>
    );
  }

  const db = getDb();
  const csrfToken = await getCsrfToken();
  const [clients, killSwitch, pendingActions] = await Promise.all([
    listIntegrationClients(db, viewer.context.actor),
    getKillSwitch(db),
    listProposedActions(db, { actor: viewer.context.actor, status: 'pending' }),
  ]);

  const [ownerRows, organisationRows] = await Promise.all([
    db
      .select({ id: users.id, name: users.displayName, email: users.email })
      .from(users)
      .where(eq(users.status, 'active'))
      .limit(200),
    db.select({ id: organisations.id, name: organisations.name }).from(organisations).limit(200),
  ]);

  const rows = await Promise.all(
    clients.map(async (client) => {
      const [liveTokens, pending] = await Promise.all([
        countLiveTokens(db, client.id),
        countPendingActions(db, client.id),
      ]);
      return {
        client,
        status: deriveIntegrationStatus({
          client: {
            status: client.status,
            scopes: client.scopes,
            lastSuccessfulRequestAt: client.lastSuccessfulRequestAt,
          },
          killSwitchEngaged: killSwitch.engaged,
          pendingActions: pending,
          liveTokens,
        }),
      };
    }),
  );

  return (
    <div className="container-page max-w-5xl space-y-10 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-3xl text-cream">Integrations</h1>
        <p className="max-w-2xl text-sm text-muted">
          A.E. reaches CARAVAN only through the authenticated API. A principal is a machine identity
          with an owner, fixed scopes and revocable tokens. No request is trusted because of where
          it came from.
        </p>
      </header>

      <section className="space-y-3 rounded-sm border border-line p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg text-cream">Kill switch</h2>
            <p className="text-sm text-muted">
              {killSwitch.engaged
                ? `Engaged ${killSwitch.engagedAt?.toISOString() ?? ''}. Every integration request is refused.`
                : 'Not engaged. Integration requests are evaluated normally.'}
            </p>
            {killSwitch.engaged && killSwitch.reason ? (
              <p className="text-xs text-muted">Reason: {killSwitch.reason}</p>
            ) : null}
          </div>
          <span
            className={
              killSwitch.engaged
                ? 'rounded-full border border-red-500/50 px-3 py-1 text-xs text-red-200'
                : 'rounded-full border border-emerald-500/40 px-3 py-1 text-xs text-emerald-200'
            }
          >
            {killSwitch.engaged ? 'Engaged' : 'Released'}
          </span>
        </div>
        <KillSwitchForm csrfToken={csrfToken} engaged={killSwitch.engaged} />
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-lg text-cream">Principals</h2>
        {rows.length === 0 ? (
          <EmptyState
            title="No integration principal yet"
            description="A.E. cannot reach CARAVAN until a principal exists and a token is issued. Creating a principal does not connect anything."
          />
        ) : (
          <ul className="space-y-2">
            {rows.map(({ client, status }) => (
              <li key={client.id} className="rounded-sm border border-line p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <Link
                      href={`/admin/integrations/${client.slug}`}
                      className="font-display text-base text-cream underline-offset-4 hover:underline"
                    >
                      {client.name}
                    </Link>
                    <p className="text-xs text-muted">
                      {client.slug} · owner {client.ownerName} ·{' '}
                      {client.organisationName ?? 'no organisation binding'}
                    </p>
                    <p className="text-xs text-muted">{status.detail}</p>
                  </div>
                  <div className="space-y-1 text-right">
                    <p className="text-xs text-gold-200">{status.label}</p>
                    <p className="text-xs text-muted">
                      {status.liveTokens} live token{status.liveTokens === 1 ? '' : 's'} ·{' '}
                      {status.pendingActions} pending
                    </p>
                    <p className="text-xs text-muted">
                      {status.lastVerifiedAt
                        ? `Last success ${status.lastVerifiedAt.toISOString()}`
                        : 'No successful request yet'}
                    </p>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-lg text-cream">Proposed actions awaiting a decision</h2>
        {pendingActions.length === 0 ? (
          <p className="text-sm text-muted">
            Nothing is waiting. Integrations cannot act on their own.
          </p>
        ) : (
          <ul className="space-y-2">
            {pendingActions.map((action) => (
              <li key={action.id} className="rounded-sm border border-gold-500/40 p-4">
                <Link
                  href={`/admin/integrations/actions/${action.id}`}
                  className="text-sm text-cream underline-offset-4 hover:underline"
                >
                  {action.capability} on{' '}
                  {action.targetId ? action.targetId.slice(0, 8) : 'a new draft'}
                </Link>
                <p className="mt-1 text-xs text-muted">
                  Requested {action.requestedAt.toISOString()} · expires{' '}
                  {action.expiresAt.toISOString()}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-4">
        <div className="space-y-1">
          <h2 className="font-display text-lg text-cream">Create a principal</h2>
          <p className="text-sm text-muted">
            Capabilities are fixed by the platform. A principal chooses among them; it cannot define
            new ones.
          </p>
        </div>
        <IntegrationCreateForm
          csrfToken={csrfToken}
          owners={ownerRows.map((owner) => ({
            value: owner.id,
            label: `${owner.name} (${owner.email})`,
          }))}
          organisations={organisationRows.map((organisation) => ({
            value: organisation.id,
            label: organisation.name,
          }))}
          scopes={INTEGRATION_SCOPES.map((scope) => {
            const capabilities = CAPABILITIES.filter((capability) => capability.scope === scope);
            return {
              value: scope,
              label: `${scope} — ${capabilities.map((capability) => capability.id).join(', ') || 'no capability'}`,
            };
          })}
        />
      </section>
    </div>
  );
}
