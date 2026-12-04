import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

type Variant = "primary" | "secondary" | "quiet";

const BASE =
  "inline-flex items-center justify-center gap-2 rounded-full font-semibold whitespace-nowrap no-underline transition-colors";

const VARIANTS: Record<Variant, string> = {
  primary:
    "bg-caravan-gold text-caravan-black hover:bg-caravan-gold-bright focus-visible:bg-caravan-gold-bright",
  secondary:
    "border border-caravan-line bg-caravan-charcoal/60 text-caravan-ink hover:border-caravan-gold/60 hover:text-caravan-gold-bright",
  quiet: "text-caravan-gold hover:text-caravan-gold-bright",
};

const SIZES = {
  md: "px-5 py-3 text-sm",
  sm: "px-4 py-2 text-sm",
} as const;

export interface ButtonLinkProps extends ComponentProps<typeof Link> {
  readonly variant?: Variant;
  readonly size?: keyof typeof SIZES;
}

export function ButtonLink({
  variant = "primary",
  size = "md",
  className,
  children,
  ...props
}: ButtonLinkProps) {
  const sizing = variant === "quiet" ? "" : SIZES[size];
  return (
    <Link
      className={`${BASE} ${VARIANTS[variant]} ${sizing} ${className ?? ""}`}
      {...props}
    >
      {children}
    </Link>
  );
}

export function ActionGroup({ children }: { readonly children: ReactNode }) {
  return <div className="mt-10 flex flex-wrap items-center gap-4">{children}</div>;
}
