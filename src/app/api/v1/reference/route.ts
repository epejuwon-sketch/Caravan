import { jsonError, jsonOk } from "@/lib/api-response";
import { resolveRequestId } from "@/lib/request-id";
import { financialInstrument, opportunityType } from "@/modules/database/schema";
import { findInstrumentLabel } from "@/content/financial-instruments";

export const dynamic = "force-dynamic";

const CATEGORY_LABELS: Record<string, string> = {
  government_grant: "Government grant",
  private_grant: "Private grant",
  grant: "Grant (legacy generic category)",
  competition: "Competition",
  accelerator: "Accelerator",
  incubator: "Incubator",
  fellowship: "Fellowship",
  scholarship: "Scholarship",
  prize: "Prize",
  award: "Award",
  loan: "Loan programme",
  equity_investment: "Equity investment",
  support_programme: "Support programme",
  development_programme: "Development programme",
  technical_assistance: "Technical assistance",
  training_programme: "Training programme",
  equipment_support: "Equipment support",
  tender: "Tender",
  procurement_contract: "Procurement contract",
  debt_financing: "Debt financing",
  convertible_financing: "Convertible financing",
  research_funding: "Research funding",
  guarantee: "Guarantee",
  subsidy: "Subsidy",
  unknown: "Not stated",
  other: "Other",
};

/**
 * Controlled vocabularies for the catalogue. Category and instrument are
 * returned separately because they answer different questions.
 */
export async function GET(request: Request): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    return jsonOk(
      {
        categories: opportunityType.enumValues.map((value) => ({
          value,
          label: CATEGORY_LABELS[value] ?? value,
        })),
        instruments: financialInstrument.enumValues.map((value) => ({
          value,
          label: findInstrumentLabel(value),
        })),
      },
      requestId,
    );
  } catch (error) {
    return jsonError(error, requestId);
  }
}
