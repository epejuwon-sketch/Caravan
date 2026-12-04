type Tone = "ready" | "attention" | "blocked" | "neutral";

const TONES: Record<Tone, string> = {
  ready: "border-caravan-success/40 bg-caravan-success/10 text-caravan-success",
  attention: "border-caravan-warning/40 bg-caravan-warning/10 text-caravan-warning",
  blocked: "border-caravan-danger/40 bg-caravan-danger/10 text-caravan-danger",
  neutral: "border-caravan-line bg-caravan-graphite text-caravan-muted",
};

function toneFor(state: string): Tone {
  switch (state) {
    case "READY":
    case "UP":
    case "UP_TO_DATE":
    case "TEST":
      return "ready";
    case "DEGRADED":
    case "INCOMPLETE":
    case "MIGRATIONS_PENDING":
    case "UNKNOWN":
    case "MIXED":
      return "attention";
    case "UNAVAILABLE":
    case "FAILED":
    case "NOT_READY":
    case "LIVE":
      return "blocked";
    default:
      return "neutral";
  }
}

export function StatusBadge({ state }: { state: string }) {
  const tone = toneFor(state);
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-0.5 font-mono text-xs tracking-wide whitespace-nowrap ${TONES[tone]}`}
    >
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {state.replaceAll("_", " ")}
    </span>
  );
}
