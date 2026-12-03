import type { OpportunityStatus } from "@/modules/database/schema";

/**
 * How a listing should be described to a visitor.
 *
 * The rule this module exists to enforce: CARAVAN only says "open for
 * applications" when the record is published, the deadline has not passed, and
 * the source was checked recently. Otherwise the page points at the official
 * source instead of implying the programme is live.
 */

export const SOURCE_FRESHNESS_DAYS = 90;

/** Narrowing helper: `!= null` is banned by the lint config. */
export function isPresent<T>(value: T | null | undefined): value is T {
  return value !== null && value !== undefined;
}

export type AvailabilityState =
  "open" | "opening_soon" | "rolling" | "closed" | "withdrawn" | "unconfirmed";

export interface AvailabilityInput {
  readonly status: OpportunityStatus;
  readonly opensAt: Date | null;
  readonly closesAt: Date | null;
  readonly rollingDeadline: boolean;
  readonly lastSourceCheckedAt: Date | null;
  readonly deadlineTimezone?: string;
}

export interface Availability {
  readonly state: AvailabilityState;
  readonly label: string;
  readonly detail: string;
  readonly acceptsApplications: boolean;
  readonly sourceFresh: boolean;
}

const MINOR_UNITS: Readonly<Record<string, number>> = {
  NGN: 2,
  GBP: 2,
  USD: 2,
  EUR: 2,
};

export function minorUnitsFor(currencyCode: string): number {
  return MINOR_UNITS[currencyCode] ?? 2;
}

export function formatDate(value: Date, timeZone = "Africa/Lagos"): string {
  const options: Intl.DateTimeFormatOptions = {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone,
  };
  try {
    return new Intl.DateTimeFormat("en-GB", options).format(value);
  } catch {
    return new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(
      value,
    );
  }
}

export function formatMoney(minor: number, currencyCode: string): string {
  const value = minor / 10 ** minorUnitsFor(currencyCode);
  try {
    return new Intl.NumberFormat("en-NG", {
      style: "currency",
      currency: currencyCode,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${currencyCode} ${value.toFixed(2)}`;
  }
}

export interface FundingAmountInput {
  readonly fundingMinMinor: number | null;
  readonly fundingMaxMinor: number | null;
  readonly fixedAwardMinor: number | null;
  readonly currencyCode: string | null;
}

/** Exact, unembellished wording. An unknown amount is never guessed. */
export function formatFunding(input: FundingAmountInput): string {
  const { fundingMinMinor, fundingMaxMinor, fixedAwardMinor, currencyCode } = input;

  if (isPresent(fixedAwardMinor) && currencyCode) {
    return formatMoney(fixedAwardMinor, currencyCode);
  }
  if (!currencyCode) return "Amount not stated";

  if (isPresent(fundingMinMinor) && isPresent(fundingMaxMinor)) {
    return `${formatMoney(fundingMinMinor, currencyCode)} – ${formatMoney(fundingMaxMinor, currencyCode)}`;
  }
  if (isPresent(fundingMinMinor)) {
    return `From ${formatMoney(fundingMinMinor, currencyCode)}`;
  }
  if (isPresent(fundingMaxMinor)) {
    return `Up to ${formatMoney(fundingMaxMinor, currencyCode)}`;
  }
  return "Amount not stated";
}

function daysBetween(earlier: Date, later: Date): number {
  return (later.getTime() - earlier.getTime()) / 86_400_000;
}

export function isSourceFresh(
  lastSourceCheckedAt: Date | null,
  now: Date = new Date(),
): boolean {
  if (!lastSourceCheckedAt) return false;
  return daysBetween(lastSourceCheckedAt, now) <= SOURCE_FRESHNESS_DAYS;
}

export function computeAvailability(
  input: AvailabilityInput,
  now: Date = new Date(),
): Availability {
  const timeZone = input.deadlineTimezone ?? "Africa/Lagos";
  const sourceFresh = isSourceFresh(input.lastSourceCheckedAt, now);

  if (input.status === "archived") {
    return {
      state: "withdrawn",
      label: "Withdrawn",
      detail: "This listing has been withdrawn from the catalogue.",
      acceptsApplications: false,
      sourceFresh,
    };
  }

  if (input.status === "expired") {
    return {
      state: "closed",
      label: "Closed",
      detail: "This programme is no longer open.",
      acceptsApplications: false,
      sourceFresh,
    };
  }

  if (input.status !== "published") {
    return {
      state: "unconfirmed",
      label: "Not available",
      detail: "This record is not part of the public catalogue.",
      acceptsApplications: false,
      sourceFresh,
    };
  }

  if (input.closesAt && input.closesAt.getTime() <= now.getTime()) {
    return {
      state: "closed",
      label: "Closed",
      detail: `The deadline passed on ${formatDate(input.closesAt, timeZone)}.`,
      acceptsApplications: false,
      sourceFresh,
    };
  }

  if (!sourceFresh) {
    return {
      state: "unconfirmed",
      label: "Check the official source",
      detail:
        "CARAVAN has not re-checked this listing recently, so it is not presented as currently accepting applications.",
      acceptsApplications: false,
      sourceFresh,
    };
  }

  if (input.rollingDeadline) {
    return {
      state: "rolling",
      label: "Rolling applications",
      detail: "The source states that applications are accepted continuously.",
      acceptsApplications: true,
      sourceFresh,
    };
  }

  if (input.opensAt && input.opensAt.getTime() > now.getTime()) {
    return {
      state: "opening_soon",
      label: "Not yet open",
      detail: `Applications open on ${formatDate(input.opensAt, timeZone)}.`,
      acceptsApplications: false,
      sourceFresh,
    };
  }

  if (input.closesAt) {
    return {
      state: "open",
      label: "Open for applications",
      detail: `Closing ${formatDate(input.closesAt, timeZone)} (${timeZone}).`,
      acceptsApplications: true,
      sourceFresh,
    };
  }

  return {
    state: "open",
    label: "Open for applications",
    detail: "The source states that applications are open. Check it for the deadline.",
    acceptsApplications: true,
    sourceFresh,
  };
}
