import type { BusinessStage } from '@/server/db/schema/enums';
import { deriveRetrievalIntent, type RetrievalIntent } from './retrieval';

/**
 * What a question asks the catalogue for. Every field is either stated in the
 * question or absent — nothing is inferred from a guess about the applicant.
 */
export type SearchIntent = RetrievalIntent & {
  /** Category slugs whose name or vocabulary appears in the question. */
  sectorSlugs: string[];
  /** "deadlines in the next 60 days" → 60. Null when no window was stated. */
  closesWithinDays: number | null;
  /** A stated minimum award, applied only when the currency is stated too. */
  amountFloor: { amount: string; currencyCode: string } | null;
  /** A stated maximum award, applied on the same terms. */
  amountCeiling: { amount: string; currencyCode: string } | null;
  /** "early-stage", "established" — a preference, never an eligibility claim. */
  businessStage: BusinessStage | null;
  /** Set when the question carries no usable search signal at all. */
  clarification: string | null;
};

export type SectorOption = { slug: string; name: string };

const EMPTY_INTENT: RetrievalIntent = {
  terms: [],
  countryCodes: [],
  fundingTypes: [],
  applicantTypes: [],
};

const MAX_WINDOW_DAYS = 365;

/** Words too generic to identify a sector on their own. */
const SECTOR_STOPWORDS = new Set([
  'and',
  'the',
  'for',
  'with',
  'sector',
  'services',
  'general',
  'other',
  'support',
  'growth',
  'finance',
  'systems',
  'public',
]);

/**
 * Vocabulary that names a sector without repeating its catalogue title. Keyed by
 * slug so a renamed category still matches the words people actually use.
 */
const SECTOR_SYNONYMS: Record<string, string[]> = {
  'agriculture-food-security': ['farm', 'farming', 'farmer', 'farmers', 'agro', 'crop', 'crops'],
  health: ['medical', 'clinic', 'clinics', 'hospital', 'hospitals', 'healthcare', 'nurse'],
  education: ['school', 'schools', 'teacher', 'teachers', 'tuition', 'literacy'],
  'climate-environment': ['climate', 'environment', 'conservation', 'renewable', 'emissions'],
  'technology-innovation': ['tech', 'software', 'digital', 'startup', 'startups', 'innovation'],
  'small-business-growth': ['business', 'businesses', 'enterprise', 'enterprises', 'msme', 'trade'],
  'research-development': ['research', 'researcher', 'researchers', 'science', 'scientific'],
  'social-inclusion': ['gender', 'disability', 'disabilities', 'refugee', 'refugees', 'youth'],
  infrastructure: ['infrastructure', 'energy', 'solar', 'transport', 'water', 'power'],
  'governance-public-sector': ['governance', 'policy', 'accountability', 'civic', 'municipal'],
  'agritech-and-food-systems': ['agritech', 'food'],
  'working-capital-finance': ['working capital', 'cash flow'],
  'equipment-and-asset-finance': ['equipment', 'machinery', 'asset finance'],
  'digital-public-infrastructure': ['digital public infrastructure', 'e-government'],
};

const STAGE_HINTS: { pattern: RegExp; stage: BusinessStage }[] = [
  { pattern: /\bidea[- ]stage\b|\bpre[- ]?seed\b|\bconcept stage\b/i, stage: 'pre_seed' },
  { pattern: /\bseed[- ]stage\b|\bjust started\b/i, stage: 'seed' },
  { pattern: /\bearly[- ]stage\b|\bearly[- ]growth\b|\bemerging\b/i, stage: 'early_growth' },
  { pattern: /\bgrowth[- ]stage\b|\bscaling\b|\bscale[- ]up\b/i, stage: 'growth' },
  { pattern: /\bestablished\b|\bmature\b|\bwell[- ]established\b/i, stage: 'established' },
];

const CURRENCY_HINTS: { pattern: RegExp; code: string }[] = [
  { pattern: /₦|\bngn\b|\bnaira\b/i, code: 'NGN' },
  { pattern: /\$|\busd\b|\bdollars?\b/i, code: 'USD' },
  { pattern: /€|\beur\b|\beuros?\b/i, code: 'EUR' },
  { pattern: /£|\bgbp\b|\bpounds?\b|\bsterling\b/i, code: 'GBP' },
];

const SCALE_WORDS: Record<string, number> = {
  k: 1_000,
  thousand: 1_000,
  m: 1_000_000,
  mn: 1_000_000,
  million: 1_000_000,
  bn: 1_000_000_000,
  billion: 1_000_000_000,
};

const FLOOR_WORDS = /\b(at least|minimum|min\.?|over|above|more than|starting at)\b/i;
const CEILING_WORDS = /\b(under|below|less than|up to|maximum|max\.?|no more than)\b/i;

function sectorTokens(option: SectorOption): string[] {
  const tokens = option.name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 4 && !SECTOR_STOPWORDS.has(token));
  return [...tokens, ...(SECTOR_SYNONYMS[option.slug] ?? [])];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesToken(text: string, token: string): boolean {
  return new RegExp(`\\b${escapeRegExp(token)}\\b`, 'i').test(text);
}

/** Category slugs named by the question, in catalogue order. */
export function deriveSectors(question: string, sectors: SectorOption[]): string[] {
  return sectors
    .filter((option) => sectorTokens(option).some((token) => matchesToken(question, token)))
    .map((option) => option.slug);
}

const DAY_PATTERN =
  /\b(?:next|within|in the next|in|over the next)\s+(\d{1,5})\s*(day|days|week|weeks|month|months)\b/i;

const NAMED_WINDOWS: { pattern: RegExp; days: number }[] = [
  { pattern: /\bthis month\b|\bthis month's\b/i, days: 30 },
  { pattern: /\bthis quarter\b/i, days: 90 },
  { pattern: /\bnext quarter\b/i, days: 90 },
];

/** Days in which the question wants a deadline, capped so a typo cannot scan a decade. */
export function deriveDeadlineWindow(question: string): number | null {
  const match = DAY_PATTERN.exec(question);
  if (match) {
    const value = Number(match[1]);
    if (!Number.isFinite(value) || value <= 0) return null;
    const unit = match[2]!.toLowerCase();
    const multiplier = unit.startsWith('day') ? 1 : unit.startsWith('week') ? 7 : 30;
    return Math.min(value * multiplier, MAX_WINDOW_DAYS);
  }

  const named = NAMED_WINDOWS.find((entry) => entry.pattern.test(question));
  return named ? named.days : null;
}

function parseAmount(raw: string): number | null {
  const cleaned = raw.replace(/,/g, '').trim();
  const match = /^(\d+(?:\.\d+)?)\s*(k|thousand|mn|m|million|bn|billion)?$/i.exec(cleaned);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  const scale = match[2] ? (SCALE_WORDS[match[2].toLowerCase()] ?? 1) : 1;
  return value * scale;
}

/**
 * Reads a stated award floor or ceiling. An amount with no direction word is not
 * a filter — "₦5m grants" does not mean "at least ₦5m", so it is left alone.
 */
export function deriveAmountBounds(question: string): {
  floor: SearchIntent['amountFloor'];
  ceiling: SearchIntent['amountCeiling'];
} {
  const currency = CURRENCY_HINTS.find((hint) => hint.pattern.test(question))?.code ?? null;

  const amountPattern =
    /(?:₦|\$|€|£|\bngn\b|\busd\b|\beur\b|\bgbp\b)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|mn|m|million|bn|billion)?\b/gi;

  let floor: { amount: string; currencyCode: string } | null = null;
  let ceiling: { amount: string; currencyCode: string } | null = null;

  for (const match of question.matchAll(amountPattern)) {
    const amount = parseAmount(`${match[1]}${match[2] ? ` ${match[2]}` : ''}`);
    if (amount === null) continue;

    // The direction word has to sit in the few words before the number, or it
    // describes a different part of the sentence.
    const start = Math.max(0, (match.index ?? 0) - 40);
    const before = question.slice(start, match.index ?? 0);

    if (FLOOR_WORDS.test(before) && !floor) {
      floor = { amount: amount.toFixed(2), currencyCode: currency ?? '' };
    } else if (CEILING_WORDS.test(before) && !ceiling) {
      ceiling = { amount: amount.toFixed(2), currencyCode: currency ?? '' };
    }
  }

  // Without a currency the comparison would mix naira with dollars, so the bound
  // is dropped rather than applied to the wrong records.
  return {
    floor: floor?.currencyCode ? floor : null,
    ceiling: ceiling?.currencyCode ? ceiling : null,
  };
}

export function deriveBusinessStage(question: string): BusinessStage | null {
  return STAGE_HINTS.find((hint) => hint.pattern.test(question))?.stage ?? null;
}

const GREETING = /^(hi|hello|hey|good (morning|afternoon|evening)|help|help me)\b[\s!.?]*$/i;

/** Words that describe the wish, not the thing being searched for. */
const GENERIC_TERMS = new Set([
  'need',
  'needs',
  'want',
  'wants',
  'looking',
  'look',
  'funding',
  'funds',
  'money',
  'support',
  'financial',
  'assistance',
  'opportunity',
  'opportunities',
  'programme',
  'programmes',
  'program',
  'programs',
  'something',
  'anything',
  'please',
]);

/**
 * Turns a question into a search intent. Pure: no database, no provider, no
 * clock. Anything the question does not say stays null so nothing is assumed
 * about the applicant.
 */
export function deriveSearchIntent(
  question: string,
  countries: { code: string; name: string }[],
  sectors: SectorOption[] = [],
): SearchIntent {
  const base = deriveRetrievalIntent(question, countries);
  const sectorSlugs = deriveSectors(question, sectors);
  const { floor, ceiling } = deriveAmountBounds(question);

  const intent: SearchIntent = {
    ...base,
    sectorSlugs,
    closesWithinDays: deriveDeadlineWindow(question),
    amountFloor: floor,
    amountCeiling: ceiling,
    businessStage: deriveBusinessStage(question),
    clarification: null,
  };

  const hasStructure =
    intent.countryCodes.length > 0 ||
    intent.fundingTypes.length > 0 ||
    intent.applicantTypes.length > 0 ||
    intent.sectorSlugs.length > 0 ||
    intent.closesWithinDays !== null;

  const specificTerms = intent.terms.filter((term) => !GENERIC_TERMS.has(term));
  if (GREETING.test(question.trim())) {
    intent.clarification =
      'Tell me what you are looking for and I will search the catalogue. For example: grants for an SME in Nigeria, or research funding closing in the next 60 days.';
  } else if (!hasStructure && specificTerms.length === 0) {
    intent.clarification =
      'Which country, kind of funding and kind of applicant should I search for? For example: grants for an NGO in Nigeria, or scholarships for postgraduate study.';
  }

  return intent;
}

export const EMPTY_SEARCH_INTENT: SearchIntent = {
  ...EMPTY_INTENT,
  sectorSlugs: [],
  closesWithinDays: null,
  amountFloor: null,
  amountCeiling: null,
  businessStage: null,
  clarification: null,
};

/** True when the intent carries at least one filter or search term. */
export function hasSearchSignal(intent: SearchIntent): boolean {
  return (
    intent.terms.length > 0 ||
    intent.countryCodes.length > 0 ||
    intent.fundingTypes.length > 0 ||
    intent.applicantTypes.length > 0 ||
    intent.sectorSlugs.length > 0 ||
    intent.closesWithinDays !== null ||
    intent.amountFloor !== null ||
    intent.amountCeiling !== null
  );
}
