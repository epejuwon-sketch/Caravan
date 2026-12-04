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
  award: "prize",
  competition: "prize",
};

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
