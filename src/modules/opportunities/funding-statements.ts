import { formatMoney } from "@/modules/opportunities/availability";

/** The phrase each stored statement kind stands for, in the reader's words. */
const KIND_LABELS: Readonly<Record<string, string>> = {
  minimum: "minimum award",
  maximum: "maximum award",
  fixed: "award",
  typical: "typical award",
  per_beneficiary: "per beneficiary",
  per_applicant: "per applicant",
  per_project: "per project",
  programme_pool: "total programme pool",
  programme_budget: "total programme budget",
  maximum_project_cost: "maximum project cost",
  eligible_cost_minimum: "minimum eligible cost",
  eligible_cost_maximum: "maximum eligible cost",
  match_requirement: "match funding required",
  funding_percentage: "of eligible costs",
  stated: "as stated",
  other: "as stated",
};

export interface DescribedStatement {
  readonly kind: string;
  readonly amountMinor: number | null;
  readonly basisPoints: number | null;
  readonly currencyCode: string | null;
  readonly qualifier: string | null;
  readonly period: string | null;
  readonly awardCount: number | null;
  readonly tierLabel: string | null;
  readonly sourceWording: string;
}

const PERIOD_LABELS: Readonly<Record<string, string>> = {
  per_year: "per year",
  per_month: "per month",
  per_quarter: "per quarter",
  total: "in total",
};

/**
 * One statement as a reader should see it. A rate is printed as a percentage
 * and a money figure as an amount; the two are never interchanged, so a
 * programme pool or a match percentage can never read as an applicant award.
 */
export function describeFundingStatement(statement: DescribedStatement): string {
  const parts: string[] = [];
  if (statement.tierLabel) parts.push(`${statement.tierLabel}:`);

  if (statement.basisPoints !== null) {
    const percent = statement.basisPoints / 100;
    const shown = Number.isInteger(percent) ? String(percent) : percent.toFixed(2);
    parts.push(`${shown}%`);
  } else if (statement.amountMinor !== null && statement.currencyCode) {
    parts.push(formatMoney(statement.amountMinor, statement.currencyCode));
  }

  const label = KIND_LABELS[statement.kind];
  if (label) parts.push(label);

  if (statement.awardCount !== null) {
    parts.push(
      `(${statement.awardCount} ${statement.awardCount === 1 ? "award" : "awards"})`,
    );
  }
  const periodLabel = statement.period ? PERIOD_LABELS[statement.period] : undefined;
  if (periodLabel) parts.push(periodLabel);
  return parts.join(" ").replace(" :", ":");
}
