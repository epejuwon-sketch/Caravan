'use client';

import type { ReactNode } from 'react';
import { useFormStatus } from 'react-dom';

export function SubmitButton({
  children,
  pendingLabel,
  variant = 'primary',
  className = '',
  name,
  value,
  disabled,
}: {
  children: ReactNode;
  pendingLabel?: string;
  variant?: 'primary' | 'secondary' | 'danger';
  className?: string;
  /** Set on buttons that choose between several actions in one form. */
  name?: string;
  value?: string;
  /** Set when the surrounding form cannot submit (for example, a dead principal). */
  disabled?: boolean;
}) {
  const { pending } = useFormStatus();

  const styles =
    variant === 'primary'
      ? 'bg-gold-500 text-ink-950 hover:bg-gold-400'
      : variant === 'danger'
        ? 'border border-red-500/60 text-red-200 hover:bg-red-500/10'
        : 'border border-line-strong text-cream hover:border-gold-500';

  return (
    <button
      type="submit"
      name={name}
      value={value}
      disabled={pending || disabled}
      className={`inline-flex items-center justify-center rounded-sm px-4 py-2.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${styles} ${className}`}
    >
      {pending ? (pendingLabel ?? 'Working…') : children}
    </button>
  );
}
