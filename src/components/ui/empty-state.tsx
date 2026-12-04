import type { ReactNode } from "react";

export interface EmptyStateProps {
  readonly title: string;
  readonly description: string;
  readonly note?: string;
  readonly action?: ReactNode;
}

export function EmptyState({ title, description, note, action }: EmptyStateProps) {
  return (
    <div className="rounded-[var(--radius-card)] border border-dashed border-caravan-line bg-caravan-charcoal/60 p-8 sm:p-12">
      <p className="text-xs tracking-[0.18em] text-caravan-gold uppercase">
        Nothing published yet
      </p>
      <h3 className="mt-3 text-xl font-semibold tracking-tight">{title}</h3>
      <p className="mt-3 max-w-2xl text-sm leading-relaxed text-caravan-muted">
        {description}
      </p>
      {note ? (
        <p className="mt-4 max-w-2xl border-l-2 border-caravan-gold-dim pl-4 text-sm leading-relaxed text-caravan-muted">
          {note}
        </p>
      ) : null}
      {action ? <div className="mt-6">{action}</div> : null}
    </div>
  );
}

export function Callout({
  tone = "info",
  title,
  children,
}: {
  readonly tone?: "info" | "warning";
  readonly title: string;
  readonly children: ReactNode;
}) {
  const toneClass =
    tone === "warning"
      ? "border-caravan-warning/40 bg-caravan-warning/10 text-caravan-warning"
      : "border-caravan-line bg-caravan-graphite text-caravan-ink";

  return (
    <aside className={`rounded-[var(--radius-card)] border px-5 py-4 ${toneClass}`}>
      <p className="text-sm font-semibold">{title}</p>
      <div className="mt-2 text-sm leading-relaxed opacity-90">{children}</div>
    </aside>
  );
}
