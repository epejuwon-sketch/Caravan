/**
 * Canonical funding-instrument classification.
 *
 * The instrument says what the applicant receives; the programme category says
 * what the programme is for. The two are separate, so a loan is never presented
 * as a grant because a page uses the word "funding".
 *
 * Evidence order is fixed: an explicit label ("Funding type: Grant") outranks
 * an instrument noun ("9% interest", "repayable"), which outranks a programme
 * category ("loan programme"). When nothing is stated the instrument is
 * `unknown` — never `grant`.
 */

import { truncate } from "../normalisation/text";

export const FUNDING_INSTRUMENTS = [
  "grant",
  "loan",
  "equity_investment",
  "debt_financing",
  "convertible_financing",
  "prize",
  "competition",
  "procurement_contract",
  "fellowship",
  "scholarship",
  "accelerator",
  "incubator",
  "research_funding",
  "technical_assistance",
  "guarantee",
  "subsidy",
  "training_programme",
  "equipment_support",
  "other",
  "unknown",
] as const;

export type FundingInstrument = (typeof FUNDING_INSTRUMENTS)[number];

export type InstrumentBasis = "labelled" | "instrument" | "category" | "none";

export interface InstrumentEvidence {
  readonly instrument: FundingInstrument;
  readonly basis: InstrumentBasis;
  /** The publisher's own wording that supports the instrument. */
  readonly evidence: string;
}

export interface FundingClassification {
  readonly instrument: FundingInstrument;
  readonly basis: InstrumentBasis;
  /** 0–1. A label is 0.95, an instrument noun 0.8, a category 0.6. */
  readonly confidence: number;
  readonly evidence: string | null;
  /** Every distinct instrument the page states, strongest first. */
  readonly components: readonly InstrumentEvidence[];
  /** Two conflicting instruments are stated with no structure that separates them. */
  readonly ambiguous: boolean;
}

interface InstrumentRule {
  readonly instrument: FundingInstrument;
  readonly pattern: RegExp;
}

/** An explicit self-description outranks every keyword. */
const LABELLED: readonly {
  readonly word: RegExp;
  readonly instrument: FundingInstrument;
}[] = [
  { word: /^grant$/, instrument: "grant" },
  { word: /^loan$/, instrument: "loan" },
  { word: /^equity(?: investment)?$/, instrument: "equity_investment" },
  { word: /^debt(?: financing)?$/, instrument: "debt_financing" },
  { word: /^convertible(?: financing| note)?$/, instrument: "convertible_financing" },
  { word: /^prize$/, instrument: "prize" },
  { word: /^competition$/, instrument: "competition" },
  { word: /^procurement(?: contract)?$/, instrument: "procurement_contract" },
  { word: /^fellowship$/, instrument: "fellowship" },
  { word: /^scholarship$/, instrument: "scholarship" },
  { word: /^accelerator$/, instrument: "accelerator" },
  { word: /^incubator$/, instrument: "incubator" },
  { word: /^research(?: funding| grant)?$/, instrument: "research_funding" },
  { word: /^technical assistance$/, instrument: "technical_assistance" },
  { word: /^guarantee$/, instrument: "guarantee" },
  { word: /^subsidy$/, instrument: "subsidy" },
];

/**
 * A label may be written "Funding type: Grant" or as a heading with the value
 * beside it ("Funding type" then "Grant"), which is how the UK Innovation
 * Funding Service states it. The separator is therefore optional, and the
 * alternation is what keeps the pattern from matching a bare heading.
 */
const LABEL_PATTERN =
  /\b(?:funding|instrument|support|finance|award|facility)\s+(?:type|instrument|kind)\s*(?:[:\-–]\s*)?(grant|loan|equity(?: investment)?|debt(?: financing)?|convertible(?: financing| note)?|prize|competition|procurement(?: contract)?|fellowship|scholarship|accelerator|incubator|research(?: funding| grant)?|technical[\s-]+assistance|guarantee|subsidy)\b/i;

/**
 * Instrument nouns, strongest first. A repayable facility is matched before the
 * generic word "funding" can pull the page towards a grant.
 */
const INSTRUMENT_RULES: readonly InstrumentRule[] = [
  {
    instrument: "convertible_financing",
    pattern: /\bconvertible (?:note|loan|bond|debenture|instrument|financing)\b/i,
  },
  { instrument: "guarantee", pattern: /\b(?:loan )?guarantee(?:s|d)?\b/i },
  {
    instrument: "equity_investment",
    pattern:
      /\b(?:equity (?:investment|financing|funding|stake|contribution)|venture capital)\b/i,
  },
  {
    instrument: "debt_financing",
    pattern:
      /\b(?:debt financing|corporate bond|series \d+ bond|senior loan|credit line)\b/i,
  },
  {
    instrument: "loan",
    pattern:
      /\b(?:loans?|lending|credit facilit(?:y|ies)|term loan|working capital|repayable|interest rate|per annum)\b/i,
  },
  { instrument: "grant", pattern: /\b(?:grants?|non-?repayable|matching grant)\b/i },
  { instrument: "subsidy", pattern: /\bsubsid(?:y|ies|ised|ized)\b/i },
  { instrument: "prize", pattern: /\bprize\b/i },
  { instrument: "competition", pattern: /\bcompetitions?\b/i },
  {
    instrument: "procurement_contract",
    pattern:
      /\b(?:tender|procurement|request for (?:proposal|quotation)|invitation to bid)\b/i,
  },
  { instrument: "fellowship", pattern: /\bfellowships?\b/i },
  { instrument: "scholarship", pattern: /\bscholarships?\b/i },
  { instrument: "accelerator", pattern: /\baccelerator\b/i },
  { instrument: "incubator", pattern: /\bincubator\b/i },
  {
    instrument: "research_funding",
    pattern: /\bresearch (?:grant|funding|programme|program|call)\b/i,
  },
  {
    instrument: "technical_assistance",
    pattern:
      /\b(?:technical[\s-]+assistance|business advisory|advisory services?|mentoring)\b/i,
  },
  {
    instrument: "equipment_support",
    pattern: /\b(?:equipment|machinery|tools?)\s+(?:grant|support|financing)\b/i,
  },
  {
    instrument: "training_programme",
    pattern: /\b(?:training|bootcamp|skills? (?:programme|program|development))\b/i,
  },
];

const CATEGORY_RULES: readonly InstrumentRule[] = [
  { instrument: "loan", pattern: /\bloan (?:programme|program|scheme|product)\b/i },
  { instrument: "grant", pattern: /\bgrant (?:programme|program|scheme|fund)\b/i },
  { instrument: "accelerator", pattern: /\baccelerator (?:programme|program)\b/i },
  { instrument: "incubator", pattern: /\bincubator (?:programme|program)\b/i },
];

/** Two different repayable-or-not instruments joined by "or" with no structure. */
const CONFLICT =
  /\b(?:grant|loan|equity|prize)\b[^.]{0,40}\bor\b[^.]{0,40}\b(?:grant|loan|equity|prize)\b/i;

function firstMatch(
  rules: readonly InstrumentRule[],
  text: string,
): { instrument: FundingInstrument; evidence: string } | null {
  let best: { instrument: FundingInstrument; evidence: string; index: number } | null =
    null;
  for (const rule of rules) {
    const match = rule.pattern.exec(text);
    if (!match) continue;
    if (best === null || (match.index ?? 0) < best.index) {
      best = { instrument: rule.instrument, evidence: match[0], index: match.index ?? 0 };
    }
  }
  return best === null ? null : { instrument: best.instrument, evidence: best.evidence };
}

function sentenceAround(text: string, index: number, length: number): string {
  const start = Math.max(0, text.lastIndexOf(".", index) + 1);
  const end = text.indexOf(".", index + length);
  // The stored extraction caps evidence at 400 characters, and a publisher's
  // sentence can be longer than that.
  return truncate(
    text
      .slice(start, end === -1 ? Math.min(text.length, index + 160) : end + 1)
      .replace(/\s+/g, " ")
      .trim(),
    400,
  );
}

export function classifyFundingInstrument(text: string): FundingClassification {
  const label = LABEL_PATTERN.exec(text);
  if (label) {
    const word = (label[1] ?? "").toLowerCase().trim();
    const match = LABELLED.find((entry) => entry.word.test(word));
    if (match) {
      return {
        instrument: match.instrument,
        basis: "labelled",
        confidence: 0.95,
        evidence: label[0],
        components: [
          { instrument: match.instrument, basis: "labelled", evidence: label[0] },
        ],
        ambiguous: false,
      };
    }
  }

  // Components are ordered by where the publisher states them, and at the same
  // position the longer, more specific wording wins ("research grant" over
  // "grant"), so the primary instrument is the page's own emphasis.
  const found: {
    instrument: FundingInstrument;
    index: number;
    length: number;
    text: string;
  }[] = [];
  const seen = new Set<FundingInstrument>();
  for (const rule of INSTRUMENT_RULES) {
    const match = rule.pattern.exec(text);
    if (!match || seen.has(rule.instrument)) continue;
    seen.add(rule.instrument);
    found.push({
      instrument: rule.instrument,
      index: match.index ?? 0,
      length: match[0].length,
      text: match[0],
    });
  }
  found.sort((a, b) => a.index - b.index || b.length - a.length);
  const components: InstrumentEvidence[] = found.map((entry) => ({
    instrument: entry.instrument,
    basis: "instrument" as const,
    evidence: sentenceAround(text, entry.index, entry.length),
  }));

  if (components.length === 0) {
    const category = firstMatch(CATEGORY_RULES, text);
    if (category) {
      return {
        instrument: category.instrument,
        basis: "category",
        confidence: 0.6,
        evidence: category.evidence,
        components: [
          {
            instrument: category.instrument,
            basis: "category",
            evidence: category.evidence,
          },
        ],
        ambiguous: false,
      };
    }
    return {
      instrument: "unknown",
      basis: "none",
      confidence: 0,
      evidence: null,
      components: [],
      ambiguous: false,
    };
  }

  const primary = components[0]!;
  const conflicting = CONFLICT.test(text) && components.length > 1;
  return {
    instrument: primary.instrument,
    basis: "instrument",
    confidence: conflicting ? 0.5 : 0.8,
    evidence: primary.evidence,
    components,
    ambiguous: conflicting,
  };
}

/**
 * Instrument components a page states, de-duplicated, in page order. Used to
 * record "lending plus advisory" without inventing a single instrument.
 */
export function classifyFundingComponents(text: string): readonly InstrumentEvidence[] {
  return classifyFundingInstrument(text).components;
}
