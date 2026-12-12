import type { ReactNode } from 'react';

const TONES = {
  default: 'border-line bg-ink-900/60',
  attention: 'border-amber-700/50 bg-amber-500/5',
} as const;

export function formatCount(value: number | null): string {
  if (value === null) return '—';
  return new Intl.NumberFormat('en-NG').format(value);
}

export function MetricCard({
  label,
  value,
  detail,
  tone = 'default',
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  tone?: keyof typeof TONES;
}) {
  return (
    <div className={`rounded-sm border p-4 ${TONES[tone]}`}>
      <dt className="text-xs font-medium tracking-wide text-muted">{label}</dt>
      <dd className="mt-2 font-display text-2xl text-cream">{value}</dd>
      {detail ? <dd className="mt-1 text-xs leading-relaxed text-muted">{detail}</dd> : null}
    </div>
  );
}

export function MetricGrid({ children }: { children: ReactNode }) {
  return <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{children}</dl>;
}
