import Link from 'next/link';
import type { ReactNode } from 'react';

const VARIANTS = {
  primary:
    'border border-gold-500 bg-gold-500 text-ink-950 hover:bg-gold-400 hover:border-gold-400',
  secondary:
    'border border-line-strong bg-transparent text-cream hover:border-gold-500 hover:text-gold-200',
  quiet: 'border border-transparent text-muted-strong hover:text-gold-300',
} as const;

export type ButtonLinkProps = {
  href: string;
  children: ReactNode;
  variant?: keyof typeof VARIANTS;
  className?: string;
  external?: boolean;
};

export function ButtonLink({
  href,
  children,
  variant = 'primary',
  className = '',
  external = false,
}: ButtonLinkProps) {
  const classes = `inline-flex items-center justify-center gap-2 rounded-sm px-5 py-3 text-sm font-semibold transition-colors ${VARIANTS[variant]} ${className}`;

  if (external) {
    return (
      <a href={href} className={classes} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    );
  }

  return (
    <Link href={href} className={classes}>
      {children}
    </Link>
  );
}
