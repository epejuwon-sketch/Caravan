import type { ReactNode } from "react";

export interface SectionProps {
  readonly id?: string;
  readonly eyebrow?: string;
  readonly title?: string;
  readonly description?: string;
  readonly children?: ReactNode;
  readonly className?: string;
  readonly headingLevel?: "h2" | "h3";
  readonly labelledBy?: string;
}

export function Section({
  id,
  eyebrow,
  title,
  description,
  children,
  className,
  headingLevel = "h2",
  labelledBy,
}: SectionProps) {
  const Heading = headingLevel;
  const headingId = title ? (id ? `${id}-heading` : undefined) : undefined;

  return (
    <section
      id={id}
      aria-labelledby={labelledBy ?? headingId}
      className={`border-b border-caravan-line/70 py-16 sm:py-24 ${className ?? ""}`}
    >
      <div className="mx-auto w-full max-w-6xl px-6">
        {eyebrow ? (
          <p className="text-[0.7rem] font-medium tracking-[0.24em] text-caravan-gold uppercase">
            {eyebrow}
          </p>
        ) : null}
        {title ? (
          <Heading
            id={headingId}
            className={`text-3xl font-semibold tracking-tight text-balance sm:text-4xl ${
              eyebrow ? "mt-3" : ""
            }`}
          >
            {title}
          </Heading>
        ) : null}
        {description ? (
          <p className="mt-4 max-w-2xl text-base leading-relaxed text-caravan-muted">
            {description}
          </p>
        ) : null}
        {children ? (
          <div className={title || description ? "mt-10" : ""}>{children}</div>
        ) : null}
      </div>
    </section>
  );
}

export function Card({
  children,
  className,
  as: As = "div",
}: {
  readonly children: ReactNode;
  readonly className?: string;
  readonly as?: "div" | "article" | "li";
}) {
  return (
    <As
      className={`rounded-[var(--radius-card)] border border-caravan-line bg-caravan-charcoal p-6 sm:p-7 ${className ?? ""}`}
    >
      {children}
    </As>
  );
}
