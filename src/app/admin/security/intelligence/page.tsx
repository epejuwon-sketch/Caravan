import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { RangeFilter } from '@/components/analytics/range-filter';
import { EmptyState } from '@/components/empty-state';
import {
  CoordinatedSignalList,
  DetectionTrend,
  OutcomeSummary,
  RuleQualityTable,
} from '@/components/admin/security-intelligence';
import { FormSection } from '@/components/ui/field';
import { rangeFromSearchParams, type SearchParams } from '@/modules/analytics/params';
import { canReadSecurity } from '@/modules/olaji/admin';
import { ANOMALY_RULES } from '@/modules/olaji/anomalies';
import { baselineCoverage, listCoordinatedSignals } from '@/modules/olaji/coordination';
import { loadSecurityIntelligence } from '@/modules/olaji/intelligence';
import { loadViewer } from '@/modules/identity/current-user';
import { formatTimestamp } from '@/lib/datetime';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Security intelligence' };
export const dynamic = 'force-dynamic';

const DAY_MS = 24 * 60 * 60 * 1000;

export default async function SecurityIntelligencePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Security intelligence" />;
  }
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/admin/security/intelligence');
  if (!canReadSecurity(viewer.context.actor)) {
    return (
      <div className="container-page max-w-3xl space-y-6 py-12">
        <h1 className="font-display text-3xl text-cream">Security intelligence</h1>
        <p className="rounded-sm border border-line bg-ink-900/60 p-6 text-sm text-muted">
          Security reporting is limited to platform security staff.
        </p>
      </div>
    );
  }

  const db = getDb();
  const params = await searchParams;
  const { range } = rangeFromSearchParams(params);

  const now = new Date();
  const report = await loadSecurityIntelligence(db, {
    preset: range.preset,
    from: range.start?.toISOString(),
    to: range.endExclusive.toISOString(),
    timezone: range.timezone,
    now,
  });

  const coordinated = await listCoordinatedSignals(db, { now });

  // Coverage is reported per baseline rule so a reader can tell "no deviation
  // found" apart from "not enough history to compare".
  const coverage = await Promise.all(
    ANOMALY_RULES.filter((rule) => rule.kind === 'baseline').map(async (rule) => ({
      rule,
      summary: await baselineCoverage(db, {
        metricKey: rule.signalType,
        category: rule.category,
        types: rule.types,
        subject: rule.subject,
        windowMinutes: rule.observationMinutes,
        from: new Date(now.getTime() - rule.baselineDays * DAY_MS),
        to: now,
      }),
    })),
  );

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Platform · Security</p>
        <h1 className="font-display text-3xl text-cream">Security intelligence</h1>
        <p className="max-w-2xl text-sm text-muted">
          Counts from stored security events, findings, alerts and cases. No sample data and no
          estimated trend: a quiet window reads zero. Conclusions come from the reviewers who
          recorded them, never from the detection rules.
        </p>
        <p className="text-xs text-muted">
          Showing {report.range.label} · generated {formatTimestamp(report.generatedAt)}
        </p>
      </header>

      <RangeFilter action="/admin/security/intelligence" range={report.range} />

      {report.rangeError ? (
        <p className="rounded-sm border border-amber-700/50 bg-amber-500/5 p-3 text-sm text-amber-200">
          {report.rangeError}
        </p>
      ) : null}

      <FormSection
        title="Findings and conclusions"
        description="How much OLAJI raised, how much a person read, and what they concluded."
      >
        <OutcomeSummary report={report} />
      </FormSection>

      <FormSection
        title="Detection volume"
        description="Stored security events and the findings derived from them, per UTC day."
      >
        <DetectionTrend days={report.detection} />
      </FormSection>

      <FormSection
        title="Rule quality"
        description="Which rules are producing findings, and whether reviewers agree with them. A rule that is mostly dismissed is a rule worth pausing."
      >
        <RuleQualityTable
          rules={report.rules}
          cohortThreshold={report.cohortThreshold}
          suppressedRules={report.suppressedRules}
        />
      </FormSection>

      <FormSection
        title="Baseline coverage"
        description="How many subjects have enough history for a comparison. A baseline that is not ready produces no findings, by design."
      >
        {coverage.length === 0 ? (
          <EmptyState
            title="No baseline rules"
            description="This build ships no baseline rules, so there is no coverage to report."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[34rem] text-sm">
              <caption className="sr-only">Subjects with a usable baseline, per rule</caption>
              <thead>
                <tr className="border-b border-line text-left text-xs text-muted">
                  <th scope="col" className="py-2 font-medium">
                    Rule
                  </th>
                  <th scope="col" className="py-2 text-right font-medium">
                    With history
                  </th>
                  <th scope="col" className="py-2 text-right font-medium">
                    Baseline ready
                  </th>
                </tr>
              </thead>
              <tbody>
                {coverage.map(({ rule, summary }) => (
                  <tr key={rule.signalType} className="border-b border-line/60">
                    <td className="py-2 text-muted-strong">
                      {rule.policy.name}
                      <span className="block font-mono text-xs text-muted">{rule.signalType}</span>
                    </td>
                    <td className="py-2 text-right tabular-nums">{summary.subjectsWithHistory}</td>
                    <td className="py-2 text-right tabular-nums">{summary.subjectsWithBaseline}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-xs leading-relaxed text-muted">
          A baseline needs at least 14 windows and 10 events of history for that subject. Below
          that, OLAJI records nothing rather than guessing.
        </p>
      </FormSection>

      <FormSection
        title="Related findings"
        description="Groups formed only from references CARAVAN records: one organisation or one integration client, with findings from at least two different rules."
      >
        <CoordinatedSignalList signals={coordinated} />
        <p className="text-xs leading-relaxed text-muted">
          A group is a reading aid, not a conclusion. Whether it is one situation or several
          unrelated ones is a reviewer&apos;s decision, and grouping never merges findings, changes
          access or raises an alert on its own.
        </p>
      </FormSection>

      <FormSection
        title="Operational health"
        description="Whether the detection pipeline itself is keeping up."
      >
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs text-muted">Events awaiting evaluation</dt>
            <dd className="text-lg text-muted-strong tabular-nums">{report.health.pending}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Events that failed evaluation</dt>
            <dd className="text-lg text-muted-strong tabular-nums">{report.health.failed}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Oldest event still pending</dt>
            <dd className="text-sm text-muted-strong">
              {report.health.oldestPendingAt
                ? formatTimestamp(report.health.oldestPendingAt)
                : 'None pending'}
            </dd>
          </div>
        </dl>
        <p className="text-xs leading-relaxed text-muted">
          Cases opened in this range: {report.cases.opened}; closed: {report.cases.closed}; median
          time to close:{' '}
          {report.cases.medianCloseHours === null
            ? 'no case closed'
            : `${report.cases.medianCloseHours} h`}
          ; notes written: {report.cases.notes}.
        </p>
      </FormSection>

      <p className="text-xs leading-relaxed text-muted">
        Rule thresholds and windows are fixed by the release that shipped them and cannot be edited
        here.{' '}
        <Link
          href="/admin/security/rules"
          className="text-gold-300 underline-offset-4 hover:underline"
        >
          See the rule registry
        </Link>{' '}
        to read what each rule needs and to pause one that is producing noise.
      </p>
    </div>
  );
}
