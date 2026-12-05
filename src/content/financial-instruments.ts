import { financialInstrument, type FinancialInstrument } from "@/modules/database/schema";

/**
 * Reader-facing labels for the financial instrument vocabulary. The instrument
 * says what the applicant receives; the category says what the programme is
 * for. They are shown separately so a repayable facility is never presented as
 * a grant.
 */
export const INSTRUMENT_LABELS: Readonly<Record<FinancialInstrument, string>> = {
  grant: "Grant (non-repayable)",
  loan: "Loan (repayable)",
  equity_investment: "Equity investment",
  prize: "Prize",
  procurement_contract: "Procurement contract",
  fellowship_award: "Fellowship award",
  scholarship_award: "Scholarship award",
  in_kind: "In-kind support",
  technical_assistance: "Technical assistance",
  debt: "Debt financing",
  convertible: "Convertible financing",
  guarantee: "Guarantee",
  subsidy: "Subsidy",
  research: "Research funding",
  unknown: "Not stated",
  other: "Other",
};

export const FINANCIAL_INSTRUMENTS = financialInstrument.enumValues.map((value) => ({
  value,
  label: INSTRUMENT_LABELS[value],
}));

export function findInstrumentLabel(value: string): string {
  return (INSTRUMENT_LABELS as Record<string, string>)[value] ?? value;
}
