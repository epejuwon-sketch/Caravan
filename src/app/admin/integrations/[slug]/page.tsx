import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import {
  ClientLifecycleForm,
  TokenIssueForm,
  TokenRevokeForm,
} from '@/components/admin/integration-forms';
import { EmptyState } from '@/components/empty-state';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { canPlatform } from '@/modules/identity/permissions';
import { capabilitiesForScopes } from '@/modules/integration/capabilities';
import {
  countLiveTokens,
  countPendingActions,
  deriveIntegrationStatus,
  getIntegrationClient,
  getKillSwitch,
  listIntegrationTokens,
} from '@/modules/integration/clients';
import { listIntegrationEvents, listProposedActions } from '@/modules/integration/proposed-actions';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Integration principal' };
export const dynamic = 'force-dynamic';

export default async function IntegrationDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return <ConfigurationNotice feature="Integrations" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/admin/integrations');

  if (!canPlatform(viewer.context.user.platformRole, 'platform.integrations.manage')) {
    return (
      <div className="container-page max-w-xl space-y-4 py-16">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-2xl text-cream">You do not have access</h1>
        <Link href="/admin/integrations" className="text-sm text-gold-300 hover:underline">
          Back to integrations
        </Link>
      </div>
    );
  }

  const { slug } = await params;
  const db = getDb();
  const client = await getIntegrationClient(db, viewer.context.actor, slug);
  if (!client) notFound();

  const csrfToken = await getCsrfToken();
  const now = new Date();
  const [tokens, killSwitch, pending, liveTokens] = await Promise.all([
    listIntegrationTokens(db, viewer.context.actor, client.id),
    getKillSwitch(db),
    countPendingActions(db, client.id),
    countLiveTokens(db, client.id),
  ]);
  const actions = await listProposedActions(db, {
    actor: viewer.context.actor,
    clientId: client.id,
    status: 'all',
  });
  const events = await listIntegrationEvents(db, { clientId: client.id, limit: 30 });

  const status = deriveIntegrationStatus({
    client: {
      status: client.status,
      scopes: client.scopes,
      lastSuccessfulRequestAt: client.lastSuccessfulRequestAt,
    },
    killSwitchEngaged: killSwitch.engaged,
    pendingActions: pending,
    liveTokens,
  });
  const capabilities = capabilitiesForScopes(client.scopes);
  const canIssue = client.status === 'active';

  return (
    <div className="container-page max-w-5xl space-y-10 py-12">
      <header className="space-y-3">
        <p className="eyebrow">
          <Link href="/admin/integrations" className="hover:underline">
            Integrations
          </Link>{' '}
          / {client.slug}
        </p>
        <h1 className="font-display text-3xl text-cream">{client.name}</h1>
        <p className="text-sm text-muted">
          Owner {client.ownerName} ·{' '}
          {client.organisationName
            ? `bound to ${client.organisationName}`
            : 'no organisation binding'}
        </p>
        {client.description ? (
          <p className="max-w-2xl text-sm text-muted">{client.description}</p>
        ) : null}
      </header>

      <section className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-sm border border-line p-4">
          <p className="text-xs tracking-wide text-muted uppercase">Connection state</p>
          <p className="mt-1 font-display text-xl text-gold-200">{status.label}</p>
          <p className="mt-1 text-sm text-muted">{status.detail}</p>
          <p className="mt-2 text-xs text-muted">
            {status.lastVerifiedAt
              ? `Last authenticated success: ${status.lastVerifiedAt.toISOString()}`
              : 'No authenticated request has succeeded yet.'}
          </p>
          {killSwitch.engaged ? (
            <p className="mt-2 text-xs text-red-200">
              The platform kill switch is engaged, so every request is refused regardless of this
              principal.
            </p>
          ) : null}
        </div>
        <div className="rounded-sm border border-line p-4">
          <p className="text-xs tracking-wide text-muted uppercase">Granted scopes</p>
          <ul className="mt-2 space-y-1 text-sm text-cream">
            {client.scopes.length === 0 ? (
              <li className="text-muted">No scopes. This principal can do nothing.</li>
            ) : (
              client.scopes.map((scope) => <li key={scope}>{scope}</li>)
            )}
          </ul>
          <p className="mt-3 text-xs tracking-wide text-muted uppercase">Capabilities</p>
          <ul className="mt-1 space-y-1 text-xs text-muted">
            {capabilities.map((capability) => (
              <li key={capability.id}>
                {capability.id} — {capability.method} {capability.path} (
                {capability.requiresApproval ? 'approval required' : 'applies directly'})
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-lg text-cream">Tokens</h2>
        <p className="text-sm text-muted">
          Only a hash is stored. A token is shown once, when issued. Revocation takes effect on the
          next request, not at expiry.
        </p>
        {tokens.length === 0 ? (
          <EmptyState
            title="No token issued"
            description="Without a token this principal cannot authenticate. Issuing one is the moment a credential exists."
          />
        ) : (
          <ul className="space-y-2">
            {tokens.map((token) => {
              const live = !token.revokedAt && token.expiresAt.getTime() > now.getTime();
              return (
                <li key={token.id} className="space-y-2 rounded-sm border border-line p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm text-cream">
                        {token.name} · <code className="text-xs">{token.prefix}…</code>
                      </p>
                      <p className="text-xs text-muted">
                        Expires {token.expiresAt.toISOString()} ·{' '}
                        {token.lastUsedAt
                          ? `last used ${token.lastUsedAt.toISOString()}`
                          : 'never used'}
                      </p>
                    </div>
                    <span
                      className={
                        token.revokedAt
                          ? 'rounded-full border border-red-500/50 px-2 py-0.5 text-xs text-red-200'
                          : live
                            ? 'rounded-full border border-emerald-500/40 px-2 py-0.5 text-xs text-emerald-200'
                            : 'rounded-full border border-line px-2 py-0.5 text-xs text-muted'
                      }
                    >
                      {token.revokedAt ? 'revoked' : live ? 'live' : 'expired'}
                    </span>
                  </div>
                  {!token.revokedAt ? (
                    <TokenRevokeForm
                      csrfToken={csrfToken}
                      tokenId={token.id}
                      slug={client.slug}
                      prefix={token.prefix}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        <TokenIssueForm
          csrfToken={csrfToken}
          clientId={client.id}
          slug={client.slug}
          disabled={!canIssue}
        />
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-lg text-cream">Proposed actions</h2>
        {actions.length === 0 ? (
          <p className="text-sm text-muted">This principal has proposed nothing.</p>
        ) : (
          <ul className="space-y-2">
            {actions.map((action) => (
              <li key={action.id} className="rounded-sm border border-line p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Link
                    href={`/admin/integrations/actions/${action.id}`}
                    className="text-sm text-cream underline-offset-4 hover:underline"
                  >
                    {action.capability} on{' '}
                    {action.targetId ? action.targetId.slice(0, 8) : 'a new draft'}
                  </Link>
                  <span className="text-xs text-muted">{action.status}</span>
                </div>
                <p className="mt-1 text-xs text-muted">
                  Requested {action.requestedAt.toISOString()} · expires{' '}
                  {action.expiresAt.toISOString()}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-lg text-cream">Containment</h2>
        <ClientLifecycleForm
          csrfToken={csrfToken}
          clientId={client.id}
          slug={client.slug}
          status={client.status}
        />
        {client.suspendedReason ? (
          <p className="text-xs text-muted">Suspended: {client.suspendedReason}</p>
        ) : null}
        {client.revocationReason ? (
          <p className="text-xs text-muted">Revoked: {client.revocationReason}</p>
        ) : null}
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-lg text-cream">Recent integration events</h2>
        <p className="text-sm text-muted">
          Every request is recorded. Metadata never contains tokens, bodies or document contents.
        </p>
        {events.length === 0 ? (
          <p className="text-sm text-muted">No events recorded for this principal.</p>
        ) : (
          <div className="overflow-x-auto rounded-sm border border-line">
            <table className="w-full text-left text-xs">
              <thead className="bg-ink-900 text-muted">
                <tr>
                  <th className="px-3 py-2 font-medium">When</th>
                  <th className="px-3 py-2 font-medium">Action</th>
                  <th className="px-3 py-2 font-medium">Capability / reason</th>
                </tr>
              </thead>
              <tbody>
                {events.map((event) => {
                  const metadata = event.metadata as Record<string, unknown>;
                  return (
                    <tr key={event.id} className="border-t border-line">
                      <td className="px-3 py-2 text-muted">{event.createdAt.toISOString()}</td>
                      <td className="px-3 py-2 text-cream">{event.action}</td>
                      <td className="px-3 py-2 text-muted">
                        {String(metadata.capability ?? '—')}
                        {metadata.reason ? ` · ${String(metadata.reason)}` : ''}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
