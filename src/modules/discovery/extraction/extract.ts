import {
  classifyApplicantTypes,
  classifyCategories,
  classifyCountries,
  classifyLabelledFundingType,
  classifyOpportunityType,
  type OpportunityTypeSlug,
} from "../normalisation/vocabulary";
import {
  extractDeadline,
  extractOpeningDate,
  parseDate,
  type ParsedDate,
} from "../normalisation/date";
import {
  extractMoney,
  isAwardQualifier,
  isUnitRateContext,
  sentenceAround,
  type MoneyExtraction,
} from "../normalisation/money";
import { normaliseWhitespace, truncate } from "../normalisation/text";
import {
  classifyFundingInstrument,
  type FundingClassification,
} from "../classification/instruments";

/**
 * Deterministic field extraction.
 *
 * Every field carries its own status. A value is `found` only when the source
 * states it, `ambiguous` when the source states something that cannot be read
 * one way, and `not_stated` otherwise. Ingestion copies only `found` values
 * into a draft, so an unstated deadline can never become a guessed one.
 *
 * The extractor is plain code: it reads text, never executes or follows it.
 * Instruction-like text is recorded as a warning and otherwise ignored.
 */

export type FieldStatus = "found" | "not_stated" | "ambiguous" | "invalid";

export interface ExtractedField<T> {
  readonly value: T | null;
  readonly status: FieldStatus;
  readonly raw: string | null;
  readonly note?: string;
}

export interface SourceDocument {
  readonly url: string;
  readonly title: string | null;
  readonly summary: string | null;
  readonly text: string;
  readonly siteName: string | null;
  readonly publishedAt: string | null;
  readonly updatedAt: string | null;
  readonly links: readonly { readonly href: string; readonly text: string }[];
}

export interface ExtractedOpportunity {
  readonly title: ExtractedField<string>;
  readonly providerName: ExtractedField<string>;
  readonly description: ExtractedField<string>;
  readonly opportunityType: ExtractedField<OpportunityTypeSlug>;
  readonly deadline: ExtractedField<string>;
  readonly deadlineTimezone: ExtractedField<string>;
  readonly opensAt: ExtractedField<string>;
  readonly funding: {
    readonly kind: ExtractedField<"fixed" | "min" | "max" | "range">;
    readonly currencyCode: ExtractedField<string>;
    readonly minMinor: ExtractedField<number>;
    readonly maxMinor: ExtractedField<number>;
    readonly fixedMinor: ExtractedField<number>;
    /**
     * Every amount the page states, with its own wording and qualifier. Kept
     * separate from the normalised range so tiers and per-beneficiary caps are
     * never collapsed into one figure.
     */
    readonly statements: readonly FundingStatement[];
    /** Named tiers, when the publisher lists them. */
    readonly tiers: readonly FundingTier[];
    /** Stated rates (interest, equity contribution), never an award. */
    readonly rates: readonly FundingRate[];
    /** How the instrument was read, with its evidence and confidence. */
    readonly instrument: FundingClassification;
  };
  readonly countries: ExtractedField<string[]>;
  readonly applicantTypes: ExtractedField<string[]>;
  readonly categories: ExtractedField<string[]>;
  readonly applicationUrl: ExtractedField<string>;
  readonly applicationInstructions: ExtractedField<string>;
  readonly rollingDeadline: ExtractedField<boolean>;
  readonly sourcePublishedAt: ExtractedField<string>;
  readonly sourceUpdatedAt: ExtractedField<string>;
  readonly warnings: readonly string[];
  readonly suspiciousInstruction: boolean;
  readonly excerpt: string;
}

export type FundingStatementKind =
  | "minimum"
  | "maximum"
  | "fixed"
  | "per_beneficiary"
  | "programme_pool"
  | "programme_budget"
  | "maximum_project_cost"
  | "match_requirement"
  | "per_project"
  | "funding_percentage";

/**
 * One figure the page states, with what the wording says it means. A statement
 * is money (`amountMinor` + `currencyCode`) or a rate (`basisPoints`), never
 * both: "60% of eligible costs" is not an amount.
 */
export interface FundingStatement {
  readonly kind: FundingStatementKind;
  readonly amountMinor: number | null;
  readonly basisPoints: number | null;
  readonly currencyCode: string | null;
  readonly qualifier: string | null;
  readonly beneficiaryCategory: string | null;
  /** What the figure is measured over when the page says so: per year, total. */
  readonly period: string | null;
  /** How many awards the figure covers, when the page states a count. */
  readonly awardCount: number | null;
  readonly wording: string;
}

/** A named tier the publisher lists, with its own range. Never inferred. */
export interface FundingTier {
  readonly label: string;
  readonly minMinor: number;
  readonly maxMinor: number;
  readonly currencyCode: string;
  /** "per person", "per business", … when the publisher states it. */
  readonly perUnit: string | null;
  readonly wording: string;
}

/** A rate the publisher states: an interest rate or an equity contribution. */
export interface FundingRate {
  readonly kind: "interest_rate" | "equity_contribution";
  readonly percent: number;
  readonly wording: string;
}

const BENEFICIARY_WORDS =
  /\bper (beneficiary|beneficiaries|person|applicant|business|enterprise|sme|msme|group|cooperative|student|woman|youth)\b/i;

function statementKind(amount: {
  kind: "fixed" | "min" | "max";
  qualifier: string | null;
}): FundingStatementKind {
  switch (amount.qualifier) {
    case "per_beneficiary":
      return "per_beneficiary";
    case "programme_pool":
      return "programme_pool";
    case "programme_budget":
      return "programme_budget";
    case "maximum_project_cost":
      return "maximum_project_cost";
    case "match_requirement":
      return "match_requirement";
    case "per_project":
      return "per_project";
    case "maximum":
      return "maximum";
    case "minimum":
      return "minimum";
    default:
      return amount.kind === "fixed"
        ? "fixed"
        : amount.kind === "min"
          ? "minimum"
          : "maximum";
  }
}

/** "per year", "per month", "total" — only when the wording states it. */
function periodOf(context: string): string | null {
  if (/\bper (?:year|annum|annually)\b|\bannual(?:ly)?\b/i.test(context))
    return "per_year";
  if (/\bper month|monthly\b/i.test(context)) return "per_month";
  if (/\bper quarter|quarterly\b/i.test(context)) return "per_quarter";
  if (/\b(?:in )?total\b|\boverall\b/i.test(context)) return "total";
  return null;
}

/** Percentages that describe funding, never an interest rate or an equity stake. */
const PERCENTAGE = /(\d{1,3}(?:\.\d{1,2})?)\s*(?:%|per ?cent\b)/gi;
const NOT_FUNDING_RATE =
  /\b(?:interest|apr|equity|stake|discount|inflation|vat|tax|fee)\b/i;
const FUNDING_RATE_CONTEXT =
  /\bcosts?\b|\bexpenditure\b|\bproject\b|\bfunding\b|\bgrant\b|\bcontribution\b/i;

/**
 * Reads stated percentages such as "up to 60% of eligible project costs" or
 * "a 25% match is required". The percentage is kept as basis points, so it can
 * never be mistaken for a cash award.
 */
export function percentageStatements(text: string): readonly FundingStatement[] {
  const seen = new Set<string>();
  const statements: FundingStatement[] = [];
  for (const match of text.matchAll(PERCENTAGE)) {
    const percent = Number(match[1]);
    if (!Number.isFinite(percent) || percent <= 0 || percent > 100) continue;
    const index = match.index ?? 0;
    const { excerpt } = sentenceAround(text, index, match[0].length);
    if (NOT_FUNDING_RATE.test(excerpt)) continue;
    if (!FUNDING_RATE_CONTEXT.test(excerpt)) continue;
    const kind: FundingStatementKind =
      /\b(?:match(?:ing)?|co-?funding|contribution)\b/i.test(excerpt)
        ? "match_requirement"
        : "funding_percentage";
    const basisPoints = Math.round(percent * 100);
    const key = `${kind}:${basisPoints}`;
    if (seen.has(key)) continue;
    seen.add(key);
    statements.push({
      kind,
      amountMinor: null,
      basisPoints,
      currencyCode: null,
      qualifier: null,
      beneficiaryCategory: null,
      period: periodOf(excerpt),
      awardCount: null,
      wording: excerpt,
    });
  }
  return statements;
}

function fundingStatements(money: MoneyExtraction): readonly FundingStatement[] {
  const seen = new Set<string>();
  const statements: FundingStatement[] = [];
  for (const amount of money.amounts) {
    const kind = statementKind(amount);
    const key = `${kind}:${amount.currencyCode}:${amount.minorUnits}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const beneficiary = BENEFICIARY_WORDS.exec(amount.context)?.[1] ?? null;
    statements.push({
      kind,
      amountMinor: amount.minorUnits,
      basisPoints: null,
      currencyCode: amount.currencyCode,
      qualifier: amount.qualifier,
      beneficiaryCategory: beneficiary ? beneficiary.toLowerCase() : null,
      period: periodOf(amount.context),
      awardCount: null,
      wording: amount.context.length > 0 ? amount.context : amount.raw,
    });
  }
  return statements;
}

/** Locates the sentence that supports a value, so a claim cites text, not a whole page. */
export function locateExcerpt(
  text: string,
  needle: string,
  maxLength = 320,
): { excerpt: string; start: number; end: number } | null {
  const cleaned = needle.replace(/\s+/g, " ").trim();
  if (cleaned.length < 3) return null;
  const probe = cleaned.slice(0, 80).toLowerCase();
  const index = text.toLowerCase().indexOf(probe);
  if (index === -1) return null;
  return sentenceAround(text, index, Math.min(cleaned.length, 80), maxLength);
}

const NOT_STATED = <T>(): ExtractedField<T> => ({
  value: null,
  status: "not_stated",
  raw: null,
});

const INSTRUCTION_PATTERNS: readonly RegExp[] = [
  /\bignore (?:all |any )?(?:previous|prior|above) instructions?\b/i,
  /\bdisregard (?:the )?(?:previous|above|system)\b/i,
  /\byou are (?:now|an?) (?:an? )?(?:assistant|ai|model|system)\b/i,
  /\bsystem prompt\b/i,
  /\b(?:approve|publish|verify) (?:this|the) (?:opportunity|record) (?:immediately|now)\b/i,
  /\bmark (?:this|it) as (?:verified|published|approved)\b/i,
  /<\|?(?:im_start|system|assistant)\|?>/i,
];

export function detectInstructionLikeText(text: string): boolean {
  return INSTRUCTION_PATTERNS.some((pattern) => pattern.test(text));
}

function titleField(document: SourceDocument): ExtractedField<string> {
  const raw = normaliseWhitespace(document.title ?? "");
  if (raw.length === 0) return NOT_STATED();
  let title = raw;
  if (document.siteName) {
    const suffix = new RegExp(
      `\\s*[|\\-–—:]\\s*${escapeRegExp(document.siteName)}\\s*$`,
      "i",
    );
    title = title.replace(suffix, "").trim();
  }
  title = title.replace(/\s*[|]\s*[^|]{2,40}$/, "").trim() || raw;
  return { value: truncate(title, 200), status: "found", raw };
}

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function providerField(document: SourceDocument): ExtractedField<string> {
  const name = normaliseWhitespace(document.siteName ?? "");
  if (name.length === 0) return NOT_STATED();
  return { value: truncate(name, 200), status: "found", raw: name };
}

function descriptionField(document: SourceDocument): ExtractedField<string> {
  const candidates = [document.summary, document.text].filter(
    (value): value is string => typeof value === "string" && value.trim().length > 0,
  );
  for (const candidate of candidates) {
    const text = normaliseWhitespace(candidate);
    if (text.length >= 80)
      return { value: truncate(text, 4000), status: "found", raw: text };
    if (text.length > 0)
      return { value: truncate(text, 4000), status: "found", raw: text };
  }
  return NOT_STATED();
}

function dateField(parsed: ParsedDate): ExtractedField<string> {
  if (parsed.status === "found" && parsed.iso) {
    return { value: parsed.iso, status: "found", raw: parsed.raw };
  }
  if (parsed.status === "ambiguous") {
    return {
      value: null,
      status: "ambiguous",
      raw: parsed.raw,
      ...(parsed.reason ? { note: parsed.reason } : {}),
    };
  }
  if (parsed.status === "invalid") {
    return {
      value: null,
      status: "invalid",
      raw: parsed.raw,
      ...(parsed.reason ? { note: parsed.reason } : {}),
    };
  }
  return NOT_STATED();
}

/** Keeps a long list of competing figures readable for the reviewer. */
function ambiguousRaw(figures: readonly string[]): string {
  const shown = figures.slice(0, 3).join(" | ");
  return figures.length > 3 ? `${shown} (+${figures.length - 3} more)` : shown;
}

function fundingFields(
  money: MoneyExtraction,
  extras: {
    readonly tiers: readonly FundingTier[];
    readonly rates: readonly FundingRate[];
    readonly instrument: FundingClassification;
    readonly text: string;
  },
): ExtractedOpportunity["funding"] {
  // When a publisher names tiers, the same figures are already recorded with
  // their label and range; repeating them as loose statements would double-count.
  const statements = [
    ...(extras.tiers.length > 0 ? [] : fundingStatements(money)),
    ...percentageStatements(extras.text),
  ];
  const shared = {
    tiers: extras.tiers,
    rates: extras.rates,
    instrument: extras.instrument,
  };
  // A pool, a programme budget, a match requirement or a project-cost ceiling
  // describes the scheme, not an award. Only an award-like figure may fill the
  // normalised award columns; the rest stay in the statements, where each keeps
  // its own meaning.
  const awardAmounts = money.amounts.filter((entry) => isAwardQualifier(entry.qualifier));
  const rangeIsAward =
    money.range !== null && awardAmounts.length === money.amounts.length;
  const leadsWithUnitRate =
    awardAmounts.length > 0 && isUnitRateContext(awardAmounts[0]!.context);
  if (rangeIsAward && money.range) {
    return {
      kind: { value: "range", status: "found", raw: null },
      currencyCode: { value: money.range.currencyCode, status: "found", raw: null },
      minMinor: { value: money.range.minMinor, status: "found", raw: null },
      maxMinor: { value: money.range.maxMinor, status: "found", raw: null },
      fixedMinor: NOT_STATED(),
      statements,
      ...shared,
    };
  }

  const amount = awardAmounts[0];
  if (!amount) {
    return {
      kind: NOT_STATED(),
      currencyCode: NOT_STATED(),
      minMinor: NOT_STATED(),
      maxMinor: NOT_STATED(),
      fixedMinor: NOT_STATED(),
      statements,
      ...shared,
    };
  }

  // Two different award figures with no stated range are ambiguous even when
  // the page's only other number was a pool.
  const awardValues = new Set(awardAmounts.map((entry) => entry.minorUnits));
  if (money.ambiguous || leadsWithUnitRate || awardValues.size > 1) {
    return {
      kind: {
        value: null,
        status: "ambiguous",
        raw: ambiguousRaw(awardAmounts.map((a) => a.raw)),
      },
      currencyCode: { value: null, status: "ambiguous", raw: null },
      minMinor: { value: null, status: "ambiguous", raw: null },
      maxMinor: { value: null, status: "ambiguous", raw: null },
      fixedMinor: { value: null, status: "ambiguous", raw: null },
      statements,
      ...shared,
    };
  }

  if (amount.kind === "min") {
    return {
      kind: { value: "min", status: "found", raw: amount.raw },
      currencyCode: { value: amount.currencyCode, status: "found", raw: null },
      minMinor: { value: amount.minorUnits, status: "found", raw: amount.raw },
      maxMinor: NOT_STATED(),
      fixedMinor: NOT_STATED(),
      statements,
      ...shared,
    };
  }

  if (amount.kind === "max") {
    return {
      kind: { value: "max", status: "found", raw: amount.raw },
      currencyCode: { value: amount.currencyCode, status: "found", raw: null },
      minMinor: NOT_STATED(),
      maxMinor: { value: amount.minorUnits, status: "found", raw: amount.raw },
      fixedMinor: NOT_STATED(),
      statements,
      ...shared,
    };
  }

  return {
    kind: { value: "fixed", status: "found", raw: amount.raw },
    currencyCode: { value: amount.currencyCode, status: "found", raw: null },
    minMinor: NOT_STATED(),
    maxMinor: NOT_STATED(),
    fixedMinor: { value: amount.minorUnits, status: "found", raw: amount.raw },
    statements,
    ...shared,
  };
}

const APPLICATION_LINK =
  /\b(apply(?: now| online)?|application|how to apply|submit(?: an)? application)\b/i;
const INSTRUCTIONS_CUE =
  /\b(how to apply|application process|to apply|how do i apply|submit your application|application instructions)\b/i;
const ROLLING_CUE = /\brolling\s+(?:deadline|basis|applications?|intake)\b/i;

function instructionsField(text: string): ExtractedField<string> {
  const match = INSTRUCTIONS_CUE.exec(text);
  if (!match) return NOT_STATED();
  const start = Math.max((match.index ?? 0) - 40, 0);
  const value = normaliseWhitespace(text.slice(start, start + 600));
  if (value.length < 20) return NOT_STATED();
  return { value: truncate(value, 1000), status: "found", raw: match[0] };
}

function applicationUrlField(document: SourceDocument): ExtractedField<string> {
  const match = document.links.find(
    (link) => APPLICATION_LINK.test(link.text) && /^https?:\/\//.test(link.href),
  );
  if (!match) return NOT_STATED();
  return { value: match.href, status: "found", raw: match.text };
}

/** A full ISO timestamp is read as the day it names, not rejected. */
function isoDay(value: string | null | undefined): string {
  if (!value) return "";
  return /^\d{4}-\d{2}-\d{2}[T ]/.test(value) ? value.slice(0, 10) : value;
}

export interface ExtractionOptions {
  /** Named tiers a publisher rule read from the page. */
  readonly tiers?: readonly FundingTier[];
  /** Stated rates a publisher rule read from the page. */
  readonly rates?: readonly FundingRate[];
  /** True when the page marks the dates it states as a past or superseded cycle. */
  readonly historicalCycle?: boolean;
  /**
   * Programme-level text to read the funding instrument from, when the record
   * covers one call of a page that states several. The instrument belongs to
   * the programme; amounts, dates and eligibility still come from the call.
   */
  readonly instrumentText?: string;
}

export function extractOpportunity(
  document: SourceDocument,
  options: ExtractionOptions = {},
): ExtractedOpportunity {
  const corpus = normaliseWhitespace(
    [document.title, document.summary, document.text].filter(Boolean).join("\n"),
  );
  const deadline = extractDeadline(corpus);
  const opening = extractOpeningDate(corpus);
  const money = extractMoney(corpus);
  const countries = classifyCountries(corpus);
  const applicants = classifyApplicantTypes(corpus);
  const categories = classifyCategories(corpus);
  const instrumentCorpus = options.instrumentText
    ? `${options.instrumentText}\n${corpus}`
    : corpus;
  const classification = classifyFundingInstrument(instrumentCorpus);
  const vocabularyType =
    classifyLabelledFundingType(instrumentCorpus) ??
    classifyOpportunityType(`${document.title ?? ""} ${corpus.slice(0, 2000)}`);
  const type =
    classification.instrument === "unknown" ? vocabularyType : classification.instrument;
  const published = parseDate(isoDay(document.publishedAt));
  const updated = parseDate(isoDay(document.updatedAt));

  const deadlineField =
    options.historicalCycle && deadline.status === "found"
      ? {
          value: null,
          status: "ambiguous" as const,
          raw: deadline.raw ?? null,
          note: "The page marks the date it states as a past or superseded cycle.",
        }
      : dateField(deadline);

  const warnings: string[] = [];
  if (detectInstructionLikeText(corpus)) {
    warnings.push("source_contains_instruction_like_text");
  }
  if (money.ambiguous) warnings.push("award_amount_ambiguous");
  if (
    !money.ambiguous &&
    money.amounts[0] &&
    isUnitRateContext(money.amounts[0].context)
  ) {
    warnings.push("award_is_unit_rate");
  }
  if (deadlineField.status === "ambiguous") warnings.push("deadline_ambiguous");
  if (options.historicalCycle && deadline.status === "found") {
    warnings.push("deadline_historical_cycle");
  }
  if (classification.ambiguous) warnings.push("funding_type_ambiguous");
  if (classification.instrument === "unknown") warnings.push("funding_type_unknown");
  if (countries.codes.length === 0 && !countries.global)
    warnings.push("eligibility_not_stated");

  const description = descriptionField(document);

  return {
    title: titleField(document),
    providerName: providerField(document),
    description,
    opportunityType:
      type === null ? NOT_STATED() : { value: type, status: "found", raw: type },
    deadline: deadlineField,
    deadlineTimezone:
      deadline.timezoneHint === null
        ? NOT_STATED()
        : { value: deadline.timezoneHint, status: "found", raw: deadline.timezoneHint },
    opensAt: dateField(opening),
    funding: fundingFields(money, {
      tiers: options.tiers ?? [],
      rates: options.rates ?? [],
      instrument: classification,
      text: document.text ?? "",
    }),
    countries:
      countries.codes.length === 0
        ? countries.global
          ? { value: [], status: "found", raw: "global" }
          : NOT_STATED()
        : { value: countries.codes, status: "found", raw: countries.codes.join(",") },
    applicantTypes:
      applicants.length === 0
        ? NOT_STATED()
        : { value: applicants, status: "found", raw: applicants.join(",") },
    categories:
      categories.length === 0
        ? NOT_STATED()
        : { value: categories, status: "found", raw: categories.join(",") },
    applicationUrl: applicationUrlField(document),
    applicationInstructions: instructionsField(corpus),
    rollingDeadline: ROLLING_CUE.test(corpus)
      ? { value: true, status: "found", raw: "rolling" }
      : NOT_STATED(),
    sourcePublishedAt: dateField(published),
    sourceUpdatedAt: dateField(updated),
    warnings,
    suspiciousInstruction: warnings.includes("source_contains_instruction_like_text"),
    excerpt: truncate(
      normaliseWhitespace(document.summary ?? document.text).slice(0, 1200),
      1200,
    ),
  };
}

/** Only values the source actually states may be written into a draft. */
export function isFound<T>(field: ExtractedField<T>): field is ExtractedField<T> & {
  value: T;
  status: "found";
} {
  return field.status === "found" && field.value !== null;
}
