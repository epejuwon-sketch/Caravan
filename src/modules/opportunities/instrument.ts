import type {
  FinancialInstrument,
  FundingStructure,
  OpportunityType,
} from "@/modules/database/schema";

/**
 * Category and instrument are different questions. The category says what the
 * programme is for; the instrument says what the applicant receives. Where the
 * category determines the instrument, this mapping encodes that; where it does
 * not, the caller must supply the instrument rather than guess.
 */
const TYPE_IMPLIES_INSTRUMENT: Partial<Record<OpportunityType, FinancialInstrument>> = {
  tender: "procurement_contract",
  procurement_contract: "procurement_contract",
  scholarship: "scholarship_award",
  fellowship: "fellowship_award",
  loan: "loan",
  equity_investment: "equity_investment",
  prize: "prize",
  // "Award" names money being awarded, not a prize: UKRI calls a research grant
  // round "small awards". A page that gives a prize says "prize" or "competition".
  award: "grant",
  competition: "prize",
  debt_financing: "debt",
  convertible_financing: "convertible",
  guarantee: "guarantee",
  subsidy: "subsidy",
  research_funding: "research",
  unknown: "unknown",
};

/**
 * What discovery records for a type when the page names the type but not the
 * instrument. It is the mapping the ingestion pipeline applies, kept here so the
 * type, the instrument and the structure of a draft cannot drift apart.
 */
const TYPE_INSTRUMENT: Partial<Record<OpportunityType, FinancialInstrument>> = {
  grant: "grant",
  fellowship: "fellowship_award",
  scholarship: "scholarship_award",
  loan: "loan",
  equity_investment: "equity_investment",
  prize: "prize",
  award: "grant",
  competition: "prize",
  equipment_support: "in_kind",
  technical_assistance: "technical_assistance",
  debt_financing: "debt",
  convertible_financing: "convertible",
  guarantee: "guarantee",
  subsidy: "subsidy",
  research_funding: "research",
  unknown: "unknown",
  support_programme: "technical_assistance",
  accelerator: "technical_assistance",
  incubator: "technical_assistance",
  training_programme: "other",
  other: "other",
};

const TYPE_STRUCTURE: Partial<Record<OpportunityType, FundingStructure>> = {
  grant: "grant",
  fellowship: "grant",
  scholarship: "grant",
  loan: "loan",
  equity_investment: "equity",
  prize: "prize",
  award: "grant",
  competition: "prize",
  equipment_support: "in_kind",
  debt_financing: "loan",
  convertible_financing: "mixed",
  guarantee: "other",
  subsidy: "other",
  research_funding: "grant",
  unknown: "other",
  training_programme: "none",
  technical_assistance: "none",
  support_programme: "none",
  accelerator: "none",
  incubator: "none",
};

export function instrumentForType(type: OpportunityType): FinancialInstrument {
  return TYPE_INSTRUMENT[type] ?? "other";
}

export function structureForType(type: OpportunityType): FundingStructure {
  return TYPE_STRUCTURE[type] ?? "other";
}

const STRUCTURE_IMPLIES_INSTRUMENT: Partial<
  Record<FundingStructure, FinancialInstrument>
> = {
  grant: "grant",
  loan: "loan",
  equity: "equity_investment",
  prize: "prize",
  in_kind: "in_kind",
  reimbursement: "grant",
};

export function deriveInstrument(
  type: OpportunityType,
  structure: FundingStructure | null | undefined,
): FinancialInstrument | null {
  return (
    TYPE_IMPLIES_INSTRUMENT[type] ??
    (structure ? (STRUCTURE_IMPLIES_INSTRUMENT[structure] ?? null) : null)
  );
}

/** Returns an error message when an explicit instrument contradicts the category. */
export function checkInstrumentConsistency(
  type: OpportunityType,
  instrument: FinancialInstrument | null | undefined,
): string | null {
  if (!instrument) return null;
  const implied = TYPE_IMPLIES_INSTRUMENT[type];
  if (implied && implied !== instrument) {
    return `A ${type.replace(/_/g, " ")} opportunity must use the "${implied}" instrument, not "${instrument}".`;
  }
  return null;
}
