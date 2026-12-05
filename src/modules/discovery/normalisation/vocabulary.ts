/**
 * Maps source wording to CARAVAN's reference vocabulary.
 *
 * The mappings are deliberately conservative: a slug is only returned when the
 * source uses a recognisable term, and everything else stays unknown rather
 * than being inferred from the provider's general description.
 */

export type OpportunityTypeSlug =
  | "grant"
  | "competition"
  | "accelerator"
  | "fellowship"
  | "support_programme"
  | "loan"
  | "equity_investment"
  | "prize"
  | "scholarship"
  | "award"
  | "incubator"
  | "technical_assistance"
  | "training_programme"
  | "equipment_support"
  | "procurement_contract"
  | "debt_financing"
  | "convertible_financing"
  | "research_funding"
  | "guarantee"
  | "subsidy"
  | "unknown"
  | "other";

/** Ordered: the first type whose wording appears wins. */
const TYPE_RULES: readonly {
  readonly type: OpportunityTypeSlug;
  readonly pattern: RegExp;
}[] = [
  { type: "scholarship", pattern: /\bscholarships?\b/i },
  { type: "fellowship", pattern: /\bfellowships?\b/i },
  { type: "accelerator", pattern: /\baccelerator\b/i },
  { type: "incubator", pattern: /\bincubator\b/i },
  { type: "competition", pattern: /\bcompetition\b/i },
  { type: "prize", pattern: /\bprize\b/i },
  { type: "award", pattern: /\bawards?\b/i },
  { type: "equity_investment", pattern: /\b(equity investment|equity financing)\b/i },
  { type: "loan", pattern: /\b(loan|credit facility)\b/i },
  { type: "training_programme", pattern: /\b(training|bootcamp|masterclass)\b/i },
  { type: "technical_assistance", pattern: /\btechnical assistance\b/i },
  { type: "equipment_support", pattern: /\b(equipment|machinery|tools? grant)\b/i },
  { type: "grant", pattern: /\bgrants?\b/i },
  { type: "support_programme", pattern: /\b(support programme|support program)\b/i },
];

/**
 * Reads an explicitly labelled funding type ("Funding type: Grant").
 *
 * A page that states its own instrument outranks the keyword scan: Innovate UK
 * calls its grant rounds "competitions", so scanning alone would record a grant
 * as a prize.
 */
const LABELLED_FUNDING_TYPE =
  /\b(?:funding|award|support|grant)\s+type\s*[:\-–]?\s*(grant|loan|equity(?: investment)?|prize|fellowship|scholarship|award|competition)\b/i;

const LABELLED_TYPE_SLUGS: Readonly<Record<string, OpportunityTypeSlug>> = {
  grant: "grant",
  loan: "loan",
  equity: "equity_investment",
  "equity investment": "equity_investment",
  prize: "prize",
  fellowship: "fellowship",
  scholarship: "scholarship",
  award: "award",
  competition: "competition",
};

export function classifyLabelledFundingType(text: string): OpportunityTypeSlug | null {
  const match = LABELLED_FUNDING_TYPE.exec(text);
  const word = match?.[1]?.toLowerCase();
  return word ? (LABELLED_TYPE_SLUGS[word] ?? null) : null;
}

export function classifyOpportunityType(text: string): OpportunityTypeSlug | null {
  for (const rule of TYPE_RULES) {
    if (rule.pattern.test(text)) return rule.type;
  }
  return null;
}

const CATEGORY_RULES: readonly { readonly slug: string; readonly pattern: RegExp }[] = [
  { slug: "grants", pattern: /\bgrants?\b/i },
  { slug: "startup-funding", pattern: /\b(startups?|seed funding|venture)\b/i },
  { slug: "sme-funding", pattern: /\b(sme|small and medium|msme)\b/i },
  { slug: "business-support", pattern: /\b(business support|advisory|mentorship)\b/i },
  {
    slug: "ngo-funding",
    pattern: /\b(ngo|non-?profit|charit(?:y|ies)|civil society)\b/i,
  },
  { slug: "healthcare-funding", pattern: /\b(health|medical|hospital|clinic)\b/i },
  { slug: "education-funding", pattern: /\b(education|school|teaching|students?)\b/i },
  { slug: "research-funding", pattern: /\bresearch\b/i },
  { slug: "competitions", pattern: /\bcompetitions?\b/i },
  { slug: "accelerators", pattern: /\baccelerators?\b/i },
  { slug: "fellowships", pattern: /\bfellowships?\b/i },
  { slug: "technical-assistance", pattern: /\btechnical assistance\b/i },
  { slug: "training", pattern: /\b(training|bootcamp|skills)\b/i },
  { slug: "equipment-support", pattern: /\b(equipment|machinery)\b/i },
];

export function classifyCategories(text: string): string[] {
  return CATEGORY_RULES.filter((rule) => rule.pattern.test(text)).map(
    (rule) => rule.slug,
  );
}

const APPLICANT_RULES: readonly { readonly slug: string; readonly pattern: RegExp }[] = [
  { slug: "individuals", pattern: /\bindividuals?\b/i },
  { slug: "students", pattern: /\bstudents?\b/i },
  { slug: "researchers", pattern: /\bresearchers?\b/i },
  { slug: "entrepreneurs", pattern: /\bentrepreneurs?\b/i },
  { slug: "founders", pattern: /\bfounders?\b/i },
  { slug: "startups", pattern: /\bstart-?ups?\b/i },
  { slug: "micro-businesses", pattern: /\bmicro-?(?:business|enterprise)/i },
  { slug: "small-businesses", pattern: /\bsmall (?:business|enterprise)/i },
  { slug: "medium-businesses", pattern: /\bmedium(?:-sized)? (?:business|enterprise)/i },
  { slug: "large-companies", pattern: /\blarge (?:compan|business|enterprise)/i },
  { slug: "businesses", pattern: /\bbusiness(?:es)?\b/i },
  { slug: "ngos", pattern: /\b(ngos?|non-?governmental)\b/i },
  { slug: "charities", pattern: /\bcharit(?:y|ies)\b/i },
  { slug: "hospitals", pattern: /\bhospitals?\b/i },
  { slug: "healthcare-providers", pattern: /\b(clinics?|health ?care providers?)\b/i },
  { slug: "healthcare", pattern: /\bhealth ?care\b/i },
  { slug: "education", pattern: /\beducation(?:al)?\b/i },
  { slug: "community-organisations", pattern: /\bcommunity organisations?\b/i },
  { slug: "organisations", pattern: /\borganisations?\b/i },
];

export function classifyApplicantTypes(text: string): string[] {
  return APPLICANT_RULES.filter((rule) => rule.pattern.test(text)).map(
    (rule) => rule.slug,
  );
}

const COUNTRY_RULES: readonly { readonly code: string; readonly pattern: RegExp }[] = [
  { code: "NG", pattern: /\b(nigeria|nigerian|lagos|abuja|naira)\b/i },
  {
    code: "GB",
    pattern:
      /\b(united kingdom|uk|britain|british|england|scotland|wales|northern ireland|london|gbp)\b/i,
  },
];

const GLOBAL_PATTERN = /\b(worldwide|global(?:ly)?|international|any country)\b/i;

export interface CountryClassification {
  readonly codes: string[];
  /** True only when the source says the programme is open internationally. */
  readonly global: boolean;
}

export function classifyCountries(text: string): CountryClassification {
  return {
    codes: COUNTRY_RULES.filter((rule) => rule.pattern.test(text)).map(
      (rule) => rule.code,
    ),
    global: GLOBAL_PATTERN.test(text),
  };
}
