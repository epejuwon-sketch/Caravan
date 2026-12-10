import type { ReactNode } from 'react';

const VARIANTS = {
  gold: 'border-gold-600/70 bg-gold-500/10 text-gold-300',
  muted: 'border-line bg-ink-800 text-muted-strong',
  positive: 'border-emerald-700/60 bg-emerald-500/10 text-emerald-300',
  warning: 'border-amber-700/60 bg-amber-500/10 text-amber-200',
  danger: 'border-red-800/60 bg-red-500/10 text-red-300',
} as const;

export type BadgeVariant = keyof typeof VARIANTS;

export function Badge({
  children,
  variant = 'muted',
}: {
  children: ReactNode;
  variant?: BadgeVariant;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-sm border px-2 py-0.5 text-[0.6875rem] font-medium tracking-wide ${VARIANTS[variant]}`}
    >
      {children}
    </span>
  );
}
