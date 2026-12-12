import Link from 'next/link';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { EmptyState } from '@/components/empty-state';
import { formatTimestamp } from '@/lib/datetime';
import type { RiskLevel } from '@/server/db/schema/enums';
import type { CoordinatedSignal, RelatedFinding } from '@/modules/olaji/coordination';
import { levelLabel, reviewOutcomeLabel, ruleKindLabel } from '@/modules/olaji/labels';
import type { DetectionDay, RuleQuality, SecurityIntelligence } from '@/modules/olaji/intelligence';

/**
 * Security intelligence presentation.
 *
 * Every table here is rendered from counts the services computed. Nothing is
 * illustrative: an empty window renders an empty state, a suppressed cohort
 * says it was suppressed, and a rule with no findings shows zero.
 */

const LEVEL_BADGE: Record<RiskLevel, BadgeVariant> = {
  critical: 'danger',
  high: 'danger',
  medium: 'warning',
  low: 'muted',
  informational: 'muted',
};

export function DetectionTrend({ days }: { days: readonly DetectionDay[] }) {
  const peak = Math.max(1, ...days.map((day) => Math.max(day.findings, day.events)));

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[30rem] text-sm">
        <caption className="sr-only">
          Stored security events and findings per day for the selected range
        </caption>
        <thead>
          <tr className="border-b border-line text-left text-xs text-muted">
            <th scope="col" className="py-2 font-medium">
              Day (UTC)
            </th>
            <th scope="col" className="py-2 text-right font-medium">
              Events
            </th>
            <th scope="col" className="py-2 text-right font-medium">
              Findings
            </th>
            <th scope="col" className="py-2 pl-4 font-medium">
              Findings per day
            </th>
          </tr>
        </thead>
        <tbody>
          {days.map((day) => (
            <tr key={day.date} className="border-b border-line/60">
              <td className="py-1.5 font-mono text-xs text-muted-strong">{day.date}</td>
              <td className="py-1.5 text-right tabular-nums">{day.events}</td>
              <td className="py-1.5 text-right tabular-nums">{day.findings}</td>
              <td className="py-1.5 pl-4">
                <span
                  aria-hidden="true"
                  className="block h-2 rounded-sm bg-gold-500/70"
                  style={{ width: `${Math.round((day.findings / peak) * 100)}%` }}
                />
                <span className="sr-only">
                  {day.findings} of a maximum of {peak} in this range
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function RuleQualityTable({
  rules,
  cohortThreshold,
  suppressedRules,
}: {
  rules: readonly RuleQuality[];
  cohortThreshold: number;
  suppressedRules: number;
}) {
  if (rules.length === 0) {
    return (
      <EmptyState
        title="No rule produced a finding in this range"
        description="Nothing to report on. A rule appears here once it raises at least one finding, or once one of its findings is reviewed."
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[44rem] text-sm">
          <caption className="sr-only">
            Findings and reviewer conclusions per rule, with small cohorts suppressed
          </caption>
          <thead>
            <tr className="border-b border-line text-left text-xs text-muted">
              <th scope="col" className="py-2 font-medium">
                Rule
              </th>
              <th scope="col" className="py-2 font-medium">
                Method
              </th>
              <th scope="col" className="py-2 text-right font-medium">
                Findings
              </th>
              <th scope="col" className="py-2 text-right font-medium">
                Reviewed
              </th>
              <th scope="col" className="py-2 text-right font-medium">
                Benign or duplicate
              </th>
            </tr>
          </thead>
          <tbody>
            {rules.map((rule) => (
              <tr key={rule.signalType} className="border-b border-line/60 align-top">
                <td className="py-2 text-muted-strong">
                  {rule.name}
                  <span className="block font-mono text-xs text-muted">{rule.signalType}</span>
                </td>
                <td className="py-2 text-xs text-muted">{ruleKindLabel(rule.kind)}</td>
                <td className="py-2 text-right tabular-nums">{rule.findings}</td>
                <td className="py-2 text-right tabular-nums">{rule.reviewed}</td>
                <td className="py-2 text-right text-xs">
                  {rule.suppressed ? (
                    <span className="text-muted">Suppressed</span>
                  ) : rule.benignShare === null ? (
                    <span className="text-muted">Not reviewed</span>
                  ) : (
                    <span className="tabular-nums">{rule.benignShare}%</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs leading-relaxed text-muted">
        Conclusions are only broken down once a rule has at least {cohortThreshold} reviewed
        findings, so a small number cannot be traced back to one case.
        {suppressedRules > 0
          ? ` ${suppressedRules} rule(s) in this range were suppressed for that reason and are shown without a breakdown.`
          : ''}
      </p>
    </div>
  );
}

export function OutcomeSummary({ report }: { report: SecurityIntelligence }) {
  const reviewed = report.findings.reviewed;
  const recorded = report.findings.outcomes.filter((row) => row.count > 0);

  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-xs text-muted">Findings raised</dt>
          <dd className="text-lg text-muted-strong tabular-nums">{report.findings.total}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Awaiting review</dt>
          <dd className="text-lg text-muted-strong tabular-nums">
            {report.findings.awaitingReview}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Reviewed</dt>
          <dd className="text-lg text-muted-strong tabular-nums">{reviewed}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Alerts raised</dt>
          <dd className="text-lg text-muted-strong tabular-nums">{report.alerts.raised}</dd>
        </div>
      </dl>

      {recorded.length === 0 ? (
        <p className="text-sm text-muted">
          No reviewer recorded an outcome in this range. Findings and alerts are still counted
          above; the per-rule breakdown needs recorded conclusions.
        </p>
      ) : (
        <ul className="space-y-1 text-sm text-muted-strong">
          {recorded.map((row) => (
            <li key={row.outcome} className="flex items-baseline justify-between gap-4">
              <span>{reviewOutcomeLabel(row.outcome)}</span>
              <span className="text-muted tabular-nums">{row.count}</span>
            </li>
          ))}
        </ul>
      )}

      <dl className="grid grid-cols-2 gap-3 border-t border-line pt-3 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-xs text-muted">Median time to acknowledge</dt>
          <dd className="text-muted-strong tabular-nums">
            {report.alerts.medianAckMinutes === null
              ? 'No acknowledged alert'
              : `${report.alerts.medianAckMinutes} min`}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Median time to resolve</dt>
          <dd className="text-muted-strong tabular-nums">
            {report.alerts.medianResolveMinutes === null
              ? 'No resolved alert'
              : `${report.alerts.medianResolveMinutes} min`}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Delivery failures</dt>
          <dd className="text-muted-strong tabular-nums">{report.alerts.deliveryFailures}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Escalated</dt>
          <dd className="text-muted-strong tabular-nums">{report.alerts.escalated}</dd>
        </div>
      </dl>
    </div>
  );
}

export function CoordinatedSignalList({ signals }: { signals: readonly CoordinatedSignal[] }) {
  if (signals.length === 0) {
    return (
      <EmptyState
        title="No related findings"
        description="No organisation or integration client produced findings from two or more rules in this window. That is the ordinary state; a group only appears when stored findings share a reference CARAVAN actually records."
      />
    );
  }

  return (
    <ul className="space-y-4">
      {signals.map((signal) => (
        <li key={signal.key} className="rounded-sm border border-line bg-ink-800/60 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={LEVEL_BADGE[signal.level]}>{levelLabel(signal.level)}</Badge>
            <span className="text-sm text-muted-strong">
              {signal.subject === 'organisation' ? 'Organisation' : 'Integration client'} ·{' '}
              {signal.findings.length} findings · {signal.distinctSignalTypes} rules
            </span>
          </div>
          <p className="mt-2 text-sm leading-relaxed text-muted">{signal.explanation}</p>
          <ul className="mt-3 space-y-2">
            {signal.findings.slice(0, 5).map((finding) => (
              <li key={finding.id} className="text-xs leading-relaxed text-muted">
                <Link
                  href={`/admin/security/findings/${finding.id}`}
                  className="font-mono text-gold-300 underline-offset-4 hover:underline"
                >
                  {finding.signalType}
                </Link>{' '}
                · {levelLabel(finding.level)} · {formatTimestamp(finding.evaluatedAt)}
                <span className="block text-muted-strong">{finding.explanation}</span>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

const REASON_LABELS: Record<RelatedFinding['reason'], string> = {
  same_organisation: 'Same organisation',
  same_integration: 'Same integration client',
  same_account: 'Same account',
  same_application: 'Same application',
};

export function RelatedFindingsList({ related }: { related: readonly RelatedFinding[] }) {
  if (related.length === 0) {
    return (
      <p className="text-sm text-muted">
        No other finding shares an organisation, integration client or account with this one in the
        last 30 days.
      </p>
    );
  }

  return (
    <ul className="space-y-2">
      {related.map((finding) => (
        <li key={finding.id} className="text-sm leading-relaxed">
          <Link
            href={`/admin/security/findings/${finding.id}`}
            className="font-mono text-xs text-gold-300 underline-offset-4 hover:underline"
          >
            {finding.signalType}
          </Link>{' '}
          <span className="text-xs text-muted">
            · {REASON_LABELS[finding.reason]} · {levelLabel(finding.level)} ·{' '}
            {formatTimestamp(finding.evaluatedAt)}
          </span>
          <span className="block text-xs text-muted-strong">{finding.explanation}</span>
        </li>
      ))}
    </ul>
  );
}
