import Link from 'next/link';
import { EXPORT_REPORT_LABELS, type ExportReportKey } from '@/modules/analytics/exports';
import { rangeQuery, type AnalyticsRange } from '@/modules/analytics/range';

/**
 * Export links carry the same range as the page. The route re-checks the session
 * and the scope before building anything, so a copied link still cannot read
 * another person's or organisation's records.
 */
export function ExportLinks({
  reports,
  range,
  scope,
}: {
  reports: readonly { report: ExportReportKey; rows: string }[];
  range: AnalyticsRange;
  scope?: Record<string, string>;
}) {
  return (
    <section aria-label="Exports" className="rounded-sm border border-line bg-ink-900/40 p-5">
      <h2 className="font-display text-lg text-cream">Download this report</h2>
      <p className="mt-1 text-xs text-muted">
        CSV, up to 5,000 rows. Each download is recorded in the audit log.
      </p>
      <ul className="mt-3 flex flex-wrap gap-2">
        {reports.map(({ report, rows }) => {
          const query = new URLSearchParams({ ...rangeQuery(range), ...(scope ?? {}) });
          return (
            <li key={report}>
              <Link
                href={`/analytics/export/${report}?${query.toString()}`}
                className="inline-flex items-center rounded-sm border border-line-strong px-3 py-2 text-sm text-cream hover:border-gold-500 hover:text-gold-200"
              >
                {EXPORT_REPORT_LABELS[report]}
                <span className="ml-2 text-xs text-muted">{rows}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
