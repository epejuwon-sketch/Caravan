export const INPUT =
  "mt-1 w-full rounded-lg border border-caravan-line bg-caravan-black/60 px-3 py-2 text-sm text-caravan-ink transition-colors hover:border-caravan-line focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-caravan-gold";

export const BUTTON =
  "inline-flex items-center rounded-full border border-caravan-line px-3 py-1.5 text-xs font-medium text-caravan-ink transition-colors hover:border-caravan-gold hover:text-caravan-gold-bright disabled:opacity-50";

export function money(minor: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-NG", { style: "currency", currency }).format(
      minor / 100,
    );
  } catch {
    return `${currency} ${(minor / 100).toFixed(2)}`;
  }
}

export function statusLabel(status: string): string {
  return status.replaceAll("_", " ");
}

/** Parses a user-typed major-unit amount into integer minor units. */
export function toMinorUnits(value: string): number {
  const parsed = Number(value.replaceAll(",", "").trim());
  return Number.isFinite(parsed) ? Math.round(parsed * 100) : 0;
}

export type Call = <T>(
  url: string,
  body: unknown,
  method?: "POST" | "PATCH" | "PUT" | "DELETE",
) => Promise<T | null>;
