/**
 * AURIELA — CARAVAN's funding intelligence assistant.
 *
 * This module defines the boundary only. No AI provider is called in this
 * milestone, no prompt is sent, and no provider credential is ever exposed to
 * the browser: provider calls must run server-side only.
 */

export const AURIELA_RULES = [
  'Distinguish verified platform facts from generated suggestions in every response.',
  'Never guarantee funding, approval or eligibility.',
  'Never invent eligibility requirements, deadlines or amounts.',
  'Never submit an application or contact a provider without explicit user authorisation.',
  'Cite the opportunity source and verification status behind any factual claim.',
] as const;

export type AurielaAvailability =
  | { available: true; provider: string }
  | { available: false; reason: 'provider_not_configured' | 'provider_not_implemented' };

export type AurielaRequestContext = {
  userId: string;
  /** Organisation context is optional and must be authorised before use. */
  organisationId?: string;
  locale: string;
};

export type OpportunitySuggestion = {
  opportunityId: string;
  rationale: string;
  /** Confidence in the *match*, never a probability of funding. */
  matchConfidence: 'low' | 'medium' | 'high';
};

export type RequirementExplanation = {
  requirement: string;
  explanation: string;
  /** True only when the explanation is grounded in stored opportunity data. */
  basedOnVerifiedRecord: boolean;
};

export type DocumentReviewNote = {
  documentId: string;
  note: string;
  severity: 'info' | 'warning';
};

/**
 * Provider-agnostic interface. Implementations are added in the AURIELA
 * milestone behind server-side credentials and rate limiting.
 */
export interface FundingIntelligenceProvider {
  readonly id: string;
  suggestOpportunities(
    context: AurielaRequestContext,
    request: string,
  ): Promise<OpportunitySuggestion[]>;
  explainRequirement(
    context: AurielaRequestContext,
    opportunityId: string,
    requirementId: string,
  ): Promise<RequirementExplanation>;
  reviewDocument(context: AurielaRequestContext, documentId: string): Promise<DocumentReviewNote[]>;
}

/**
 * Reports honest availability. A key in the environment is not enough: without a
 * registered provider implementation AURIELA stays unavailable.
 */
export function getAurielaAvailability(
  env: Record<string, string | undefined> = process.env,
): AurielaAvailability {
  const provider = env.AURIELA_PROVIDER?.trim();
  if (!provider) {
    return { available: false, reason: 'provider_not_configured' };
  }
  return { available: false, reason: 'provider_not_implemented' };
}
