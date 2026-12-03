import { JOURNEY_STEPS } from "@/content/journey";

export function HowItWorksSteps({
  showStatus = true,
}: {
  readonly showStatus?: boolean;
}) {
  return (
    <ol className="grid gap-4 md:grid-cols-2">
      {JOURNEY_STEPS.map((step) => (
        <li
          key={step.number}
          className="rounded-[var(--radius-card)] border border-caravan-line bg-caravan-charcoal p-5"
        >
          <div className="flex items-baseline justify-between gap-4">
            <span className="font-mono text-xs text-caravan-gold-dim">
              {String(step.number).padStart(2, "0")}
            </span>
            {showStatus ? (
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[11px] tracking-[0.08em] uppercase ${
                  step.status === "available"
                    ? "border-caravan-gold/50 bg-caravan-gold/10 text-caravan-gold-bright"
                    : "border-caravan-line bg-caravan-graphite text-caravan-muted"
                }`}
              >
                {step.status === "available" ? "Available" : "Planned"}
              </span>
            ) : null}
          </div>
          <h3 className="mt-3 text-base font-semibold text-caravan-ink">{step.title}</h3>
          <p className="mt-2 text-sm leading-relaxed text-caravan-muted">
            {step.description}
          </p>
          {showStatus ? (
            <p className="mt-3 border-t border-caravan-line pt-3 text-xs leading-relaxed text-caravan-muted">
              {step.statusNote}
            </p>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
