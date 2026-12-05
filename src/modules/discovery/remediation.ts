import { instrumentForType, structureForType } from "@/modules/opportunities/instrument";
import type { FundingAmountKind, OpportunityType } from "@/modules/database/schema";

import { documentFromHtml } from "./extraction/document";
import {
  extractOpportunity,
  isFound,
  type ExtractedOpportunity,
} from "./extraction/extract";
import { fundingFields } from "./ingestion/pipeline";
import { isoDateToDate } from "./normalisation/date";
import { evaluatePublisherPage } from "./publishers";
import type { PublisherRule } from "./publishers/types";

/**
 * Re-derives an unpublished draft from what its page states now.
 *
 * A draft is written by whatever extractor ran on the day, so a parser fix does
 * not reach drafts that already exist. The plan below is deliberately narrow: a
 * value the page states is written, a value it no longer states is left alone,
 * and the award figures and their statement rows are treated as one set so a
 * corrected figure cannot leave the old statement beside it.
 */

export interface StoredAmount {
  readonly kind: FundingAmountKind;
  readonly amountMinor: number | null;
  readonly basisPoints?: number | null;
  readonly currencyCode: string | null;
  readonly period?: string | null;
  readonly awardCount?: number | null;
  readonly tierLabel: string | null;
  readonly qualifier: string | null;
  readonly sourceWording: string;
  readonly sortOrder: number;
}

export interface DraftSnapshot {
  readonly id: string;
  readonly title: string;
  readonly opportunityType: OpportunityType;
  readonly financialInstrument: string | null;
  readonly fundingStructure: string | null;
  readonly currencyCode: string | null;
  readonly fundingMinMinor: number | null;
  readonly fundingMaxMinor: number | null;
  readonly fixedAwardMinor: number | null;
  readonly opensAt: Date | null;
  readonly closesAt: Date | null;
  readonly amounts: readonly StoredAmount[];
}

export interface PlannedAmount {
  readonly kind: FundingAmountKind;
  readonly amountMinor: number | null;
  readonly basisPoints?: number | null;
  readonly currencyCode: string | null;
  readonly period?: string | null;
  readonly awardCount?: number | null;
  readonly tierLabel: string | null;
  readonly qualifier: string | null;
  readonly sourceWording: string;
  readonly sortOrder: number;
}

export interface RemediationPlan {
  /** Opportunity columns to write. Empty when the page agrees with the draft. */
  readonly patch: Record<string, unknown>;
  /** The complete statement set the page supports, in reading order. */
  readonly amounts: readonly PlannedAmount[];
  readonly amountsChanged: boolean;
  /** Set when the page would produce a record the database must refuse. */
  readonly blocker: string | null;
}

function dayOf(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

/** Tiers first (each as a min/max pair), then the loose statements, as ingested. */
function desiredAmounts(extraction: ExtractedOpportunity): PlannedAmount[] {
  const rows: PlannedAmount[] = [];
  let order = 0;
  for (const tier of extraction.funding.tiers) {
    const shared = {
      currencyCode: tier.currencyCode,
      tierLabel: tier.label.slice(0, 120),
      qualifier: tier.perUnit,
      sourceWording: tier.wording.slice(0, 300),
    };
    rows.push({
      ...shared,
      kind: "minimum",
      amountMinor: tier.minMinor,
      basisPoints: null,
      period: null,
      awardCount: null,
      sortOrder: order++,
    });
    rows.push({
      ...shared,
      kind: "maximum",
      amountMinor: tier.maxMinor,
      basisPoints: null,
      period: null,
      awardCount: null,
      sortOrder: order++,
    });
  }
  for (const statement of extraction.funding.statements) {
    rows.push({
      kind: statement.kind,
      amountMinor: statement.amountMinor,
      basisPoints: statement.basisPoints,
      currencyCode: statement.currencyCode,
      period: statement.period,
      awardCount: statement.awardCount,
      tierLabel: null,
      qualifier: statement.qualifier,
      sourceWording: statement.wording.slice(0, 500),
      sortOrder: order++,
    });
  }
  return rows;
}

function sameAmounts(
  stored: readonly StoredAmount[],
  desired: readonly PlannedAmount[],
): boolean {
  if (stored.length !== desired.length) return false;
  const key = (row: StoredAmount | PlannedAmount) =>
    [
      row.kind,
      row.amountMinor ?? "",
      row.basisPoints ?? "",
      row.currencyCode ?? "",
      row.period ?? "",
      row.awardCount ?? "",
      row.tierLabel ?? "",
      row.qualifier ?? "",
      row.sourceWording,
    ].join("|");
  const left = stored.map(key).sort();
  const right = desired.map(key).sort();
  return left.every((value, index) => value === right[index]);
}

export function planDraftRemediation(input: {
  readonly draft: DraftSnapshot;
  readonly extraction: ExtractedOpportunity;
}): RemediationPlan {
  const { draft, extraction } = input;
  const patch: Record<string, unknown> = {};

  if (isFound(extraction.title) && extraction.title.value !== draft.title) {
    patch.title = extraction.title.value;
  }

  // A rolling deadline has no closing day, and a page that no longer states a
  // date is not evidence that the date was withdrawn.
  const rolling =
    isFound(extraction.rollingDeadline) && extraction.rollingDeadline.value === true;
  const closesAt =
    isFound(extraction.deadline) && !rolling
      ? isoDateToDate(extraction.deadline.value, true)
      : null;
  const opensAt = isFound(extraction.opensAt)
    ? isoDateToDate(extraction.opensAt.value, false)
    : null;

  if (closesAt && dayOf(closesAt) !== dayOf(draft.closesAt)) patch.closesAt = closesAt;
  if (opensAt && dayOf(opensAt) !== dayOf(draft.opensAt)) patch.opensAt = opensAt;

  if (
    isFound(extraction.opportunityType) &&
    extraction.opportunityType.value !== draft.opportunityType
  ) {
    patch.opportunityType = extraction.opportunityType.value;
  }

  // The award columns are re-derived as a set, so a figure the extractor no
  // longer accepts is cleared rather than left standing. A page that states no
  // money at all is not evidence that the amount was withdrawn.
  const desired = desiredAmounts(extraction);
  const funding = fundingFields(extraction);
  if (funding.currencyCode !== null || desired.length > 0) {
    if (funding.currencyCode !== draft.currencyCode) {
      patch.currencyCode = funding.currencyCode;
    }
    if (funding.fundingMinMinor !== draft.fundingMinMinor) {
      patch.fundingMinMinor = funding.fundingMinMinor;
    }
    if (funding.fundingMaxMinor !== draft.fundingMaxMinor) {
      patch.fundingMaxMinor = funding.fundingMaxMinor;
    }
    if (funding.fixedAwardMinor !== draft.fixedAwardMinor) {
      patch.fixedAwardMinor = funding.fixedAwardMinor;
    }
  }

  // Type, instrument and structure move together, so a corrected type cannot
  // leave a prize instrument on what is now a grant.
  const type =
    (patch.opportunityType as OpportunityType | undefined) ?? draft.opportunityType;
  const instrument = instrumentForType(type);
  const structure = structureForType(type);
  if (instrument !== draft.financialInstrument) patch.financialInstrument = instrument;
  if (structure !== draft.fundingStructure) patch.fundingStructure = structure;

  // A page that states no figure may simply be a partial render; leaving the
  // existing statements alone is safer than deleting evidence of what it said.
  const amounts: readonly PlannedAmount[] =
    desired.length > 0 ? desired : draft.amounts.map((row) => ({ ...row }));
  const amountsChanged = desired.length > 0 && !sameAmounts(draft.amounts, desired);

  const effectiveOpens = (patch.opensAt as Date | null | undefined) ?? draft.opensAt;
  const effectiveCloses = (patch.closesAt as Date | null | undefined) ?? draft.closesAt;
  const blocker =
    effectiveOpens && effectiveCloses && effectiveOpens >= effectiveCloses
      ? "opening date is not before the closing date"
      : null;

  return { patch, amounts, amountsChanged, blocker };
}

/**
 * Reads a page the way ingestion would and plans the draft's update from it.
 *
 * A rule is applied when the source has one, and a page that states several
 * calls is read section by section, so the draft is re-derived from the same
 * text it was ingested from rather than from the whole page.
 */
export function planRemediationFromPage(input: {
  readonly rule: PublisherRule | null;
  readonly html: string;
  readonly url: string;
  readonly sectionKey: string;
  readonly draft: DraftSnapshot;
}): { readonly plan: RemediationPlan } | { readonly missingSection: true } {
  const evaluation = input.rule
    ? evaluatePublisherPage({ rule: input.rule, html: input.html, url: input.url })
    : null;
  const section = evaluation?.sections.find((entry) => entry.key === input.sectionKey);
  if (input.sectionKey && !section) return { missingSection: true };

  const base = documentFromHtml(input.html, input.url);
  const document = section
    ? {
        ...base,
        title: section.content.title,
        text: section.content.text,
        links: section.content.links,
      }
    : base;

  const extraction = extractOpportunity(document, {
    ...(evaluation ? { tiers: evaluation.tiers, rates: evaluation.rates } : {}),
    ...(section && evaluation ? { instrumentText: evaluation.content.text } : {}),
  });
  return { plan: planDraftRemediation({ draft: input.draft, extraction }) };
}
