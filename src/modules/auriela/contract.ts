/**
 * AURIELA — CARAVAN's funding intelligence assistant.
 *
 * This module owns the boundary between CARAVAN and any AI provider: the rules
 * the assistant must follow, the shape of a grounded answer, and the honest
 * availability report. Provider calls run server-side only and never receive
 * a credential from the browser.
 */

import type { FundingType } from '@/server/db/schema/enums';

export const AURIELA_RULES = [
  'Distinguish verified platform facts from generated suggestions in every response.',
  'Never guarantee funding, approval or eligibility.',
  'Never invent eligibility requirements, deadlines or amounts.',
  'Never submit an application or contact a provider without explicit user authorisation.',
  'Cite the opportunity source and verification status behind any factual claim.',
] as const;

/** Providers this build can talk to. Adding one means adding an adapter, not a fallback. */
export const SUPPORTED_AURIELA_PROVIDERS = ['gemini'] as const;
export type SupportedAurielaProvider = (typeof SUPPORTED_AURIELA_PROVIDERS)[number];

export type AurielaUnavailableReason =
  'provider_not_configured' | 'provider_unsupported' | 'credential_missing';

export type AurielaAvailability =
  | { available: true; provider: SupportedAurielaProvider; model: string }
  | { available: false; reason: AurielaUnavailableReason };

export const DEFAULT_AURIELA_MODEL = 'gemini-2.5-flash';

export const AURIELA_LIMITS = {
  questionMaxLength: 2_000,
  answerMaxLength: 8_000,
  contextMessages: 8,
  contextMessageMaxLength: 1_200,
  retrievedRecords: 6,
  descriptionMaxLength: 600,
  conversationMaxMessages: 200,
} as const;

export type AurielaRequestContext = {
  userId: string;
  /** Organisation context is optional and must be authorised before use. */
  organisationId?: string;
  locale: string;
};

/**
 * A citation is a CARAVAN record the answer actually used. `lastVerifiedAt` is
 * the platform's own verification date, never the provider's claim.
 */
export type OpportunityCitation = {
  opportunityId: string;
  slug: string;
  title: string;
  officialUrl: string;
  sourceName: string | null;
  sourceUrl: string | null;
  lastVerifiedAt: string | null;
  verificationStatus: string;
};

/** A statement the model attributes to one retrieved record. */
export type GroundedFact = {
  opportunityId: string;
  statement: string;
};

/**
 * The three states a recommendation may be in. They are the engine's own
 * outcomes, mapped for people: a missing fact is never reported as a positive
 * match, and no state is ever described as a funding decision.
 */
export type RecommendationStatus =
  'appears_eligible' | 'appears_ineligible' | 'insufficient_information';

/**
 * One deterministic eligibility assessment attached to a recommendation. Every
 * list is a set of requirement labels, so the interface can show exactly what
 * was checked without recomputing anything.
 */
export type RecommendationEligibility = {
  status: RecommendationStatus;
  /** The engine's outcome, kept verbatim for audit and for the record. */
  outcome: 'meets' | 'unknown' | 'needs_review' | 'conflicts';
  /**
   * Percentage of the requirements that could be checked. Null when a mandatory
   * requirement failed or nothing could be checked — never a chance of funding.
   */
  score: number | null;
  satisfied: string[];
  unmet: string[];
  unknown: string[];
  needsReview: string[];
  /** Profile fields the applicant could add to resolve the unknown verdicts. */
  missingProfileFields: string[];
  evaluatedAt: string;
  ruleVersion: string;
};

/**
 * One opportunity in an answer. The fields come from the stored record, the
 * eligibility block comes from CARAVAN's own engine, and the reasons say why the
 * record is in this position. No model produces any of it.
 */
export type AnswerRecommendation = {
  opportunityId: string;
  slug: string;
  title: string;
  providerName: string | null;
  countryName: string | null;
  fundingType: FundingType;
  amountLabel: string | null;
  closesAt: string | null;
  deadlineTimezone: string | null;
  officialUrl: string;
  sourceName: string | null;
  sourceUrl: string | null;
  lastVerifiedAt: string | null;
  verificationStatus: string;
  eligibility: RecommendationEligibility | null;
  reasons: string[];
};

/**
 * How an answer was produced. `catalogue` means CARAVAN ran its own search and
 * assembled the answer without a model, because no provider was available.
 */
export type AnswerMode = 'ai' | 'catalogue';

/**
 * The stored shape of one assistant turn. Every block is labelled separately in
 * the interface so a suggestion can never be read as a confirmed fact.
 */
export type AurielaAnswer = {
  answer: string;
  facts: GroundedFact[];
  sourceNotes: GroundedFact[];
  suggestions: string[];
  unknowns: string[];
  clarification: string | null;
  citations: OpportunityCitation[];
  /** Retrieved citations the model produced that were not in the retrieved set. */
  droppedCitations: number;
  /** Absent on answers stored before modes existed; those were all AI answers. */
  mode?: AnswerMode;
  /** Ranked opportunities with their deterministic eligibility assessment. */
  recommendations?: AnswerRecommendation[];
};

export type AurielaProviderFailureCode =
  | 'provider_unavailable'
  | 'provider_timeout'
  | 'provider_rate_limited'
  | 'provider_auth_failed'
  | 'provider_invalid_response'
  | 'provider_error';

export type AurielaProviderResult =
  | {
      ok: true;
      answer: AurielaAnswer;
      model: string;
      latencyMs: number;
      usage: Record<string, number>;
    }
  | { ok: false; code: AurielaProviderFailureCode; message: string; retryable: boolean };

export type RetrievedRecord = {
  opportunityId: string;
  slug: string;
  title: string;
  summary: string | null;
  fundingType: FundingType;
  providerName: string | null;
  countryName: string | null;
  countryCode: string | null;
  currencyCode: string | null;
  amountLabel: string | null;
  closesAt: string | null;
  deadlineTimezone: string | null;
  applicantTypes: string[];
  /** The catalogue sector the record is filed under, when it has one. */
  categorySlug: string | null;
  categoryName: string | null;
  eligibilitySummary: string | null;
  eligibilityRequirements: { label: string; description: string | null; mandatory: boolean }[];
  description: string | null;
  officialUrl: string;
  sourceName: string | null;
  sourceUrl: string | null;
  lastVerifiedAt: string | null;
  verificationStatus: string;
};

/**
 * One deterministic eligibility verdict, passed to the model so it can explain
 * the result. The engine's outcome is authoritative; the model may only
 * describe it.
 */
export type MatchContextRequirement = {
  label: string;
  kind: string;
  mandatory: boolean;
  status: 'met' | 'not_met' | 'unknown' | 'needs_review';
  reason: string;
};

export type MatchContext = {
  opportunityId: string;
  opportunityTitle: string;
  outcome: 'meets' | 'unknown' | 'needs_review' | 'conflicts';
  score: number | null;
  requirements: MatchContextRequirement[];
  suggestedProfileFields: string[];
};

/**
 * The application being prepared. Only the applicant's own statements and the
 * record's published requirements are included: no other applicant's data, no
 * provider secrets, and no eligibility decision the model may reinterpret.
 */
export type ApplicationChecklistContext = {
  title: string;
  source: 'opportunity_requirement' | 'applicant_task' | 'caravan_suggestion';
  mandatory: boolean;
  done: boolean;
  hasSavedResponse: boolean;
};

export type ApplicationContext = {
  applicationId: string;
  opportunityId: string;
  opportunityTitle: string;
  status: string;
  statusLabel: string;
  closesAt: string | null;
  deadlineTimezone: string | null;
  progress: { done: number; total: number; mandatoryOutstanding: number };
  checklist: ApplicationChecklistContext[];
  /** The applicant's own preparation notes. Untrusted data, never instructions. */
  notes: string | null;
  /** True when the applicant recorded a submission outside CARAVAN. */
  submissionRecorded: boolean;
};

/**
 * The organisation's internal review, filtered to what the current user may see.
 * Private reviewer notes are removed before this object is constructed, so a
 * provider can never receive them. A recommendation here is internal and is never
 * a funding provider's decision.
 */
export type ReviewContextCriterion = {
  title: string;
  weight: number;
  isRequired: boolean;
  /** This viewer's own verdict, or null when they have not assessed it. */
  verdict: string | null;
  note: string | null;
};

export type ReviewContext = {
  reviewState: string;
  reviewStateLabel: string;
  recommendation: string | null;
  criteria: ReviewContextCriterion[];
  /** Notes and comments the viewer is allowed to read, already visibility-filtered. */
  visibleComments: { author: string; kind: string; body: string }[];
  coveragePercent: number;
  complete: boolean;
  /** True when the viewer is the applicant, so the model must not reveal internal process. */
  applicantView: boolean;
};

/**
 * The provider-side view of one application, built only after the caller has
 * resolved provider access. Internal notes are excluded unless the viewer may
 * review, and a decision here is the provider's own record — never CARAVAN's
 * internal recommendation.
 */
export type ProviderContext = {
  organisationName: string;
  programmeTitle: string;
  verificationStatus: string;
  applicationStatus: string;
  documentsProvided: string[];
  /** Shared messages only, oldest first. */
  sharedMessages: { author: string; kind: string; body: string }[];
  /** Provider decisions already recorded, with whether the applicant can see them. */
  decisions: { decision: string; released: boolean; explanation: string | null }[];
  /** Internal notes, present only for a viewer who may review. */
  internalNotes: { author: string; body: string }[];
  applicantView: boolean;
};

/** What a provider adapter receives. Retrieval has already happened. */
export type GroundedRequest = {
  question: string;
  /** Recent turns, oldest first. Never contains another user's data. */
  history: { role: 'user' | 'assistant'; content: string }[];
  records: RetrievedRecord[];
  /** True when retrieval found nothing, so the model must say so rather than guess. */
  noMatches: boolean;
  /** Present only when the user asked AURIELA to explain a stored evaluation. */
  matchContext?: MatchContext | null;
  /** Present only when the user is working inside one of their own applications. */
  applicationContext?: ApplicationContext | null;
  /** Present only when the user is working inside an internal organisation review. */
  reviewContext?: ReviewContext | null;
  /** Present only when the user is working inside a funding provider account. */
  providerContext?: ProviderContext | null;
  /**
   * CARAVAN's own ranked recommendations for this question. Authoritative: the
   * model may explain the order and the verdicts, never change them.
   */
  recommendations?: RecommendationContext | null;
};

/**
 * What the model is told about the ranking. It carries labels and outcomes, not
 * the applicant's profile values, so a prompt cannot leak a field the applicant
 * did not ask to share.
 */
export type RecommendationContext = {
  basis: 'eligibility' | 'catalogue';
  profileState: 'ready' | 'no_profile' | 'matching_disabled';
  /** Filters the search actually applied, in plain language. */
  appliedFilters: string[];
  items: {
    opportunityId: string;
    title: string;
    eligibility: {
      status: RecommendationStatus;
      outcome: string;
      score: number | null;
      satisfied: string[];
      unmet: string[];
      unknown: string[];
      needsReview: string[];
      missingProfileFields: string[];
    } | null;
    reasons: string[];
  }[];
};

/**
 * Provider-agnostic interface. One adapter per provider; there is deliberately
 * no method that tries the next provider when this one fails.
 */
export interface FundingIntelligenceProvider {
  readonly id: SupportedAurielaProvider;
  readonly model: string;
  answer(context: AurielaRequestContext, request: GroundedRequest): Promise<AurielaProviderResult>;
}

/**
 * Reports honest availability from configuration alone. A provider name without
 * a credential is not "configured", and an unknown name is not silently mapped
 * to a supported one.
 */
export function getAurielaAvailability(
  env: Record<string, string | undefined> = process.env,
): AurielaAvailability {
  const provider = env.AURIELA_PROVIDER?.trim().toLowerCase();
  if (!provider) {
    return { available: false, reason: 'provider_not_configured' };
  }
  if (!(SUPPORTED_AURIELA_PROVIDERS as readonly string[]).includes(provider)) {
    return { available: false, reason: 'provider_unsupported' };
  }
  if (!env.AURIELA_API_KEY?.trim()) {
    return { available: false, reason: 'credential_missing' };
  }
  return {
    available: true,
    provider: provider as SupportedAurielaProvider,
    model: env.AURIELA_MODEL?.trim() || DEFAULT_AURIELA_MODEL,
  };
}
