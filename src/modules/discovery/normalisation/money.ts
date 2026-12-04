/**
 * Money parsing.
 *
 * Amounts are converted to exact integer minor units with BigInt arithmetic and
 * a hard ceiling. A value that cannot be represented exactly is refused rather
 * than rounded, and an ambiguous page (several different amounts, mixed
 * currencies) is reported as ambiguous so ingestion leaves the field unset.
 */

const SYMBOLS: Readonly<Record<string, string>> = {
  "₦": "NGN",
  N: "NGN",
  $: "USD",
  "£": "GBP",
  "€": "EUR",
};

const CODES = ["NGN", "USD", "GBP", "EUR"] as const;

const MINOR_UNITS: Readonly<Record<string, number>> = { NGN: 2, USD: 2, GBP: 2, EUR: 2 };

const SCALES: Readonly<Record<string, bigint>> = {
  thousand: 1_000n,
  k: 1_000n,
  million: 1_000_000n,
  m: 1_000_000n,
  mn: 1_000_000n,
  billion: 1_000_000_000n,
  bn: 1_000_000_000n,
};

const CEILING = 1_000_000_000_000_000;

export type AmountKind = "fixed" | "min" | "max";

export interface ParsedAmount {
  readonly currencyCode: string;
  readonly minorUnits: number;
  readonly kind: AmountKind;
  readonly raw: string;
}

export interface MoneyExtraction {
  readonly amounts: readonly ParsedAmount[];
  readonly ambiguous: boolean;
  /** Set when two amounts form an explicit "between X and Y" range. */
  readonly range: {
    readonly minMinor: number;
    readonly maxMinor: number;
    readonly currencyCode: string;
  } | null;
}

function toMinorUnits(
  numberText: string,
  currencyCode: string,
  scale: bigint,
): number | null {
  const cleaned = numberText.replace(/,/g, "");
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const [whole = "", fraction = ""] = cleaned.split(".");
  if (fraction.length > 6) return null;

  const minorUnits = MINOR_UNITS[currencyCode];
  if (minorUnits === undefined) return null;
  if (fraction.length > minorUnits) return null;

  const numerator =
    BigInt(whole) * 10n ** BigInt(fraction.length) + BigInt(fraction || "0");
  const exponent = minorUnits - fraction.length;
  const value = numerator * scale * 10n ** BigInt(exponent);

  if (value > BigInt(CEILING)) return null;
  return Number(value);
}

function kindFromPrefix(prefix: string): AmountKind {
  if (/\b(up to|maximum|max\.?|not exceeding|no more than)\b/i.test(prefix)) return "max";
  if (/\b(at least|minimum|min\.?|starting (?:at|from))\b/i.test(prefix)) return "min";
  return "fixed";
}

interface RawMatch {
  readonly index: number;
  readonly currencyCode: string;
  readonly minorUnits: number;
  readonly kind: AmountKind;
  readonly raw: string;
}

/**
 * Naira is commonly written as `N50,000`, `=N=500,000` or `N5M`. A bare `N`
 * only counts as a currency marker when a digit follows it and it is not the
 * tail of a word, so `IN2015` or `N1` inside prose cannot become an amount.
 */
const AMOUNT_PATTERN =
  /(₦|\$|£|€|(?<![A-Za-z])N=?(?=[0-9])|\bNGN\b|\bUSD\b|\bGBP\b|\bEUR\b)\s?([0-9][0-9,]*(?:\.[0-9]+)?)\s*(thousand|million|billion|mn|bn|k|m)?|([0-9][0-9,]*(?:\.[0-9]+)?)\s*(thousand|million|billion)\s+(naira|dollars?|pounds?|euros?)/gi;

function currencyFromWord(word: string): string | null {
  const lower = word.toLowerCase();
  if (lower.startsWith("naira")) return "NGN";
  if (lower.startsWith("dollar")) return "USD";
  if (lower.startsWith("pound")) return "GBP";
  if (lower.startsWith("euro")) return "EUR";
  return null;
}

export function extractMoney(text: string): MoneyExtraction {
  const matches: RawMatch[] = [];

  for (const match of text.matchAll(AMOUNT_PATTERN)) {
    const [raw, symbol, numberA, scaleA, numberB, scaleB, word] = match;
    const index = match.index ?? 0;

    let currencyCode: string | null = null;
    if (symbol) {
      const normalised = symbol.replace(/^=/, "").replace(/=$/, "");
      currencyCode = SYMBOLS[normalised] ?? normalised.toUpperCase();
    } else if (word) {
      currencyCode = currencyFromWord(word);
    }
    if (!currencyCode || !CODES.includes(currencyCode as (typeof CODES)[number]))
      continue;

    const numberText = numberA ?? numberB ?? "";
    const scaleWord = (scaleA ?? scaleB ?? "").toLowerCase();
    const bareNaira = symbol === "N" || symbol === "N=";
    if (
      bareNaira &&
      scaleWord.length === 0 &&
      !numberText.includes(",") &&
      numberText.replace(/\./g, "").length < 4
    ) {
      continue;
    }
    const scale = scaleWord ? (SCALES[scaleWord] ?? 1n) : 1n;

    const minorUnits = toMinorUnits(numberText, currencyCode, scale);
    if (minorUnits === null) continue;

    const prefix = text.slice(Math.max(index - 40, 0), index);
    matches.push({
      index,
      currencyCode,
      minorUnits,
      kind: kindFromPrefix(prefix),
      raw: raw.trim(),
    });
  }

  const amounts: ParsedAmount[] = matches.map(
    ({ currencyCode, minorUnits, kind, raw }) => ({
      currencyCode,
      minorUnits,
      kind,
      raw,
    }),
  );

  const currencies = new Set(amounts.map((amount) => amount.currencyCode));
  let range: MoneyExtraction["range"] = null;

  if (matches.length === 2) {
    const [first, second] = matches as [RawMatch, RawMatch];
    const between = text.slice(Math.max(first.index - 30, 0), first.index);
    const gap = text.slice(first.index + first.raw.length, second.index);
    if (
      /\b(and|to)\b|[-–—]/i.test(gap) &&
      first.currencyCode === second.currencyCode &&
      (/\bbetween\b/i.test(between) || /^\s*[-–—]\s*$/.test(gap))
    ) {
      const minMinor = Math.min(first.minorUnits, second.minorUnits);
      const maxMinor = Math.max(first.minorUnits, second.minorUnits);
      range = { minMinor, maxMinor, currencyCode: first.currencyCode };
    }
  }

  return {
    amounts,
    ambiguous: currencies.size > 1 || amounts.length > 2,
    range,
  };
}
