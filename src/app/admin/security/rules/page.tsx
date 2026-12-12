import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { RuleStateForm } from '@/components/admin/security-forms';
import { EmptyState } from '@/components/empty-state';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import { formatTimestamp } from '@/lib/datetime';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { canReadSecurity, canWriteSecurity } from '@/modules/olaji/admin';
import { categoryLabel, levelLabel, ruleKindLabel } from '@/modules/olaji/labels';
import { listRuleHistory, listRuleRegistry, type RuleRegistryEntry } from '@/modules/olaji/rules';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Detection rules' };
export const dynamic = 'force-dynamic';

const KIND_BADGE: Record<RuleRegistryEntry['kind'], BadgeVariant> = {
  threshold: 'muted',
  baseline: 'gold',
  sequence: 'warning',
};

export default async function SecurityRulesPage() {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return <ConfigurationNotice feature="Detection rules" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/admin/security/rules');
  if (!canReadSecurity(viewer.context.actor)) {
    return (
      <div className="container-page max-w-3xl space-y-6 py-12">
        <h1 className="font-display text-3xl text-cream">Detection rules</h1>
        <p className="rounded-sm border border-line bg-ink-900/60 p-6 text-sm text-muted">
          The rule registry is limited to platform security staff.
        </p>
      </div>
    );
  }

  const db = getDb();
  const [rules, csrfToken] = await Promise.all([listRuleRegistry(db), getCsrfToken()]);
  const mayWrite = canWriteSecurity(viewer.context.actor);

  const withHistory = await Promise.all(
    rules.map(async (rule) => ({
      rule,
      history: await listRuleHistory(db, { ruleKey: rule.key }),
    })),
  );

  const paused = rules.filter((rule) => !rule.enabled);

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Platform · Security</p>
        <h1 className="font-display text-3xl text-cream">Detection rules</h1>
        <p className="max-w-2xl text-sm text-muted">
          Every rule this build can run, with the version it is versioned under, the evidence it
          needs and the history of anyone who paused it. Thresholds and windows ship with a release
          and cannot be edited here; pausing is the one runtime change, and it needs a reason.
        </p>
        <p className="text-xs text-muted">
          {rules.length} rule(s) · {paused.length} paused · {rules.length - paused.length} running
        </p>
      </header>

      {paused.length > 0 ? (
        <div className="rounded-sm border border-amber-700/50 bg-amber-500/5 p-4 text-sm text-amber-200">
          <p className="font-medium">{paused.length} rule(s) are paused.</p>
          <p className="mt-1 text-xs leading-relaxed">
            A paused rule raises nothing, so the behaviour it watches is currently unreported. The
            reason and the person who paused it are recorded below and in the audit trail.
          </p>
        </div>
      ) : null}

      {rules.length === 0 ? (
        <EmptyState
          title="No rules registered"
          description="This build ships no detection rules, so nothing can be evaluated."
        />
      ) : (
        withHistory.map(({ rule, history }) => (
          <FormSection key={rule.signalType} title={rule.name} description={rule.description}>
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge variant={KIND_BADGE[rule.kind]}>{ruleKindLabel(rule.kind)}</Badge>
                <Badge variant={rule.enabled ? 'positive' : 'danger'}>
                  {rule.enabled ? 'Running' : 'Paused'}
                </Badge>
                <span className="font-mono text-muted">{rule.key}</span>
                <span className="text-muted">
                  · signal {rule.signalType} · {categoryLabel(rule.category)} · version{' '}
                  {rule.version}
                  {rule.registeredAt
                    ? ` · registered ${formatTimestamp(rule.registeredAt)}`
                    : ' · not yet registered in this database'}
                </span>
              </div>

              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-muted">Watches</dt>
                  <dd className="font-mono text-xs text-muted-strong">
                    {rule.eventTypes.join(', ')}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Window</dt>
                  <dd className="text-muted-strong">
                    {rule.windowMinutes} minutes
                    {rule.baseline
                      ? ` · baseline of ${rule.baseline.baselineDays} days, fires above ${rule.baseline.ratioFloor}× the ordinary upper bound`
                      : ''}
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-xs text-muted">Evidence required</dt>
                  <dd className="text-muted-strong">{rule.evidenceRequirement}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-xs text-muted">Thresholds</dt>
                  <dd className="space-y-1">
                    {rule.thresholds.map((threshold) => (
                      <span key={threshold.minEvents} className="block text-xs text-muted-strong">
                        {threshold.minEvents}+ events → {levelLabel(threshold.level)} · severity{' '}
                        {threshold.severity}/5 · confidence {threshold.confidence}%
                      </span>
                    ))}
                  </dd>
                </div>
                {rule.pausedReason ? (
                  <div className="sm:col-span-2">
                    <dt className="text-xs text-muted">Paused</dt>
                    <dd className="text-muted-strong">
                      {rule.pausedReason}
                      {rule.pausedAt ? ` — ${formatTimestamp(rule.pausedAt)}` : ''}
                    </dd>
                  </div>
                ) : null}
              </dl>

              {mayWrite ? (
                <div className="rounded-sm border border-line bg-ink-900/60 p-4">
                  <RuleStateForm
                    csrfToken={csrfToken}
                    ruleKey={rule.key}
                    enabled={rule.enabled}
                    ruleName={rule.name}
                  />
                </div>
              ) : (
                <p className="text-xs text-muted">
                  Pausing a rule needs the security management permission.
                </p>
              )}

              {history.length > 0 ? (
                <div>
                  <h3 className="text-xs font-semibold tracking-wide text-muted-strong">
                    Change history
                  </h3>
                  <ul className="mt-2 space-y-1 text-xs text-muted">
                    {history.map((change, index) => (
                      <li key={`${change.at.toISOString()}-${index}`}>
                        {formatTimestamp(change.at)} ·{' '}
                        {change.action === 'security.rule.paused' ? 'Paused' : 'Resumed'}
                        {typeof change.metadata.reason === 'string'
                          ? ` — ${change.metadata.reason}`
                          : ''}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </FormSection>
        ))
      )}

      <p className="text-xs leading-relaxed text-muted">
        Detection reads stored events only and calls no external service, so the same data always
        produces the same findings.{' '}
        <Link
          href="/admin/security/intelligence"
          className="text-gold-300 underline-offset-4 hover:underline"
        >
          Security intelligence
        </Link>{' '}
        shows what each rule has actually produced.
      </p>
    </div>
  );
}
