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

const QUALIFIER_PATTERNS: readonly [AmountQualifier, RegExp][] = [
  // A programme's own budget and the pool set aside for one call are different
  // facts: the first describes the whole scheme, the second what this round can
  // pay. Budget is matched first so "total programme budget" is not read as a
  // pool, and "pool" is matched only when the wording says pool.
  [
    "programme_budget",
    /\b(?:total (?:fund|budget)|programme (?:budget|fund)|total programme (?:budget|funding)|overall (?:budget|fund)|fund size)\b/i,
  ],
  ["programme_pool", /\b(?:pool of|total pool|programme pool|funding pool|a pool)\b/i],
  [
    "match_requirement",
    /\b(?:match(?:ing)?[- ](?:fund(?:s|ing)?|contribution)|co-?funding|matched funding|match of)\b/i,
  ],
  [
    "maximum_project_cost",
    /\b(?:maximum|total|max\.?)\s+(?:project|eligible|grant[- ]eligible)\s+costs?\b/i,
  ],
  ["per_project", /\bper (?:project|award|grant|application)\b/i],
  [
    "per_beneficiary",
    /\bper (?:beneficiary|beneficiar(?:y|ies)|person|applicant|business|enterprise|sme|msme|group|cooperative|student|woman|youth)\b/i,
  ],
  ["maximum", /\b(?:maximum|max\.?|up to|not exceeding|ceiling|cap(?:ped)? at)\b/i],
  ["minimum", /\b(?:minimum|min\.?|at least|starting (?:from|at)|from)\b/i],
];

/** A sentence window around an offset, clipped so no more of the page is copied than needed. */
export function sentenceAround(
  text: string,
  index: number,
  length: number,
  maxLength = 320,
): { excerpt: string; start: number; end: number } {
  const before = text.slice(0, index);
  const after = text.slice(index + length);
  const startBoundary = Math.max(
    before.lastIndexOf(". "),
    before.lastIndexOf("! "),
    before.lastIndexOf("? "),
    before.lastIndexOf("\n"),
  );
  const start = startBoundary === -1 ? 0 : startBoundary + 1;
  const candidates = [
    after.indexOf(". "),
    after.indexOf("! "),
    after.indexOf("? "),
    after.indexOf("\n"),
  ].filter((value) => value !== -1);
  const end =
    candidates.length === 0 ? text.length : index + length + Math.min(...candidates) + 1;
  const excerpt = text.slice(start, end).trim();
  const clipped =
    excerpt.length > maxLength ? `${excerpt.slice(0, maxLength - 1)}…` : excerpt;
  return { excerpt: clipped, start, end };
}

/**
 * A rate per hectare, per employee and the like is not an award: the programme
 * pays it per unit of output, so storing it as the award would overstate or
 * understate what an applicant can receive.
 */
const UNIT_RATE =
  /\bper (?:hectare|acre|employee|learner|apprentice|place|pupil|student|home|property|vehicle|chargepoint|charge point|kwh|mwh|tonne|tree|square metre|sqm|sq ft|mile|km|journey|night|bed|desk|workstation|member|household|site|installation|practitioner|staff member)\b/i;

export function isUnitRateContext(context: string): boolean {
  return UNIT_RATE.test(context);
}

function qualifierFor(context: string): AmountQualifier {
  for (const [qualifier, pattern] of QUALIFIER_PATTERNS) {
    if (pattern.test(context)) return qualifier;
  }
  return null;
}

export type AmountKind = "fixed" | "min" | "max";

export interface ParsedAmount {
  readonly currencyCode: string;
  readonly minorUnits: number;
  readonly kind: AmountKind;
  readonly raw: string;
  /** The sentence the amount appears in, preserved so a reviewer can read it. */
  readonly context: string;
  /** What the surrounding words say the figure limits, if anything. */
  readonly qualifier: AmountQualifier;
}

export type AmountQualifier =
  | "per_beneficiary"
  | "programme_pool"
  | "programme_budget"
  | "match_requirement"
  | "maximum_project_cost"
  | "per_project"
  | "maximum"
  | "minimum"
  | null;

/**
 * Figures that describe a scheme rather than an award. A pool, a programme
 * budget, a match requirement or a project-cost ceiling says what the money is
 * for; storing any of them as the award would overstate what one applicant can
 * receive.
 */
const SCHEME_QUALIFIERS: ReadonlySet<AmountQualifier> = new Set<AmountQualifier>([
  "programme_pool",
  "programme_budget",
  "match_requirement",
  "maximum_project_cost",
]);

export function isAwardQualifier(qualifier: AmountQualifier): boolean {
  return !SCHEME_QUALIFIERS.has(qualifier);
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
  readonly context: string;
  readonly qualifier: AmountQualifier;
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
    // A zero or negative amount is not a funding statement: it is usually a
    // currency symbol in a navigation element or a placeholder such as "£0".
    // Emitting it would create a claim the schema rejects and a reviewer cannot use.
    if (minorUnits === null || minorUnits <= 0) continue;

    const prefix = text.slice(Math.max(index - 40, 0), index);
    const window = sentenceAround(text, index, raw.length);
    matches.push({
      index,
      currencyCode,
      minorUnits,
      kind: kindFromPrefix(prefix),
      raw: raw.trim(),
      context: window.excerpt,
      qualifier: qualifierFor(window.excerpt),
    });
  }

  const amounts: ParsedAmount[] = matches.map(
    ({ currencyCode, minorUnits, kind, raw, context, qualifier }) => ({
      currencyCode,
      minorUnits,
      kind,
      raw,
      context,
      qualifier,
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
