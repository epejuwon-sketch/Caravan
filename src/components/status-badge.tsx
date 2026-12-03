type Tone = "ready" | "attention" | "blocked" | "neutral";

const TONES: Record<Tone, string> = {
  ready: "border-caravan-gold/50 bg-caravan-gold/10 text-caravan-gold-bright",
  attention: "border-amber-500/40 bg-amber-500/10 text-amber-200",
  blocked: "border-red-500/40 bg-red-500/10 text-red-200",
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
      className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-0.5 font-mono text-xs tracking-wide ${TONES[tone]}`}
    >
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {state.replaceAll("_", " ")}
    </span>
  );
}
