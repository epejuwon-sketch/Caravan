import type { ReactNode } from 'react';
import type { CohortRow } from '@/modules/analytics/privacy';
import { formatCount } from './metric-card';

/**
 * A ranked breakdown rendered as a table. The bar is decorative; the numbers are
 * the content, so the table is readable with a screen reader and without colour.
 */
export function BreakdownTable({
  title,
  description,
  rows,
  emptyMessage,
  total,
  footer,
}: {
  title: string;
  description?: string;
  rows: readonly CohortRow[];
  emptyMessage: string;
  total?: number;
  footer?: ReactNode;
}) {
  const sum = total ?? rows.reduce((acc, row) => acc + row.count, 0);
  const max = rows.reduce((acc, row) => Math.max(acc, row.count), 0);

  return (
    <section aria-label={title} className="rounded-sm border border-line bg-ink-900/60 p-6">
      <h2 className="font-display text-xl text-cream">{title}</h2>
      {description ? <p className="mt-1 text-sm text-muted">{description}</p> : null}

      {rows.length === 0 ? (
        <p className="mt-4 rounded-sm border border-dashed border-line-strong px-4 py-6 text-sm text-muted">
          {emptyMessage}
        </p>
      ) : (
        <table className="mt-4 w-full text-sm">
          <caption className="sr-only">{title}</caption>
          <thead>
            <tr className="border-b border-line text-left text-xs text-muted">
              <th scope="col" className="py-2 pr-4 font-medium">
                Category
              </th>
              <th scope="col" className="w-20 py-2 pr-4 text-right font-medium">
                Count
              </th>
              <th scope="col" className="w-20 py-2 text-right font-medium">
                Share
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const share = sum > 0 ? Math.round((row.count / sum) * 100) : 0;
              return (
                <tr key={row.key} className="border-b border-line/60 last:border-0">
                  <th scope="row" className="py-2.5 pr-4 text-left font-normal text-cream">
                    {row.label}
                    <span
                      aria-hidden="true"
                      className="mt-1 block h-1 rounded-sm bg-gold-500/50"
                      style={{ width: max > 0 ? `${Math.max((row.count / max) * 100, 2)}%` : 0 }}
                    />
                  </th>
                  <td className="py-2.5 pr-4 text-right text-muted-strong tabular-nums">
                    {formatCount(row.count)}
                  </td>
                  <td className="py-2.5 text-right text-muted tabular-nums">{share}%</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {footer ? <div className="mt-3 text-xs text-muted">{footer}</div> : null}
    </section>
  );
}
