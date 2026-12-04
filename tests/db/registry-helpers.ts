import { systemContext } from "@/modules/auth/access";
import type { Actor } from "@/modules/auth/actor";
import { getDatabase, getSqlClient } from "@/modules/database/client";
import * as repo from "@/modules/database/repositories";
import type { Opportunity } from "@/modules/database/schema";

/** Internal fixture context. Registry writes have no user-facing path yet. */
export const SYSTEM = systemContext("admin_console");

export function actorFor(userId: string): Actor {
  return {
    userId,
    email: "actor@example.com",
    displayName: null,
    status: "active",
    emailVerified: true,
    sessionId: "00000000-0000-0000-0000-000000000000",
    sessionExpiresAt: new Date(Date.now() + 60_000),
  };
}

export async function captureError(operation: Promise<unknown>): Promise<unknown> {
  try {
    await operation;
    return null;
  } catch (error) {
    return error;
  }
}

export async function truncateRegistry(): Promise<void> {
  await getSqlClient().unsafe(`truncate table
    discovery_candidate_changes,
    discovery_run_errors,
    discovery_candidate_matches,
    discovery_candidates,
    discovery_runs,
    discovery_sources,
    audit_events,
    provider_sources,
    opportunity_evidence,
    opportunity_source_checks,
    opportunity_sources,
    opportunity_status_history,
    eligibility_criteria,
    application_response_versions,
    application_responses,
    application_questions,
    application_disbursements,
    application_awards,
    application_budget_items,
    application_funding_requests,
    application_notes,
    application_tasks,
    application_status_history,
    applications,
    documents,
    opportunity_required_documents,
    opportunity_beneficiary_types,
    opportunity_categories,
    opportunity_countries,
    opportunities,
    funding_providers,
    organisation_invitations,
    organisation_memberships,
    organisations,
    integration_records,
    applicant_profile_categories,
    applicant_profiles,
    users,
    cities
    cascade`);
}

export async function makeUser(email: string): Promise<string> {
  const user = await repo.createUser(getDatabase(), SYSTEM, { email });
  return user.id;
}

/**
 * A reviewer must be an active account with a verified email, so fixtures that
 * publish or review use this instead of `makeUser`.
 */
export async function makeReviewer(email = "reviewer@example.com"): Promise<string> {
  const id = await makeUser(email);
  await getSqlClient().unsafe(
    `update users set email_verified_at = now() where id = $1`,
    [id],
  );
  return id;
}

export interface ProviderOptions {
  readonly slug?: string;
  readonly officialName?: string;
  readonly providerTypeSlug?: string;
  readonly website?: string;
}

export async function makeProvider(options: ProviderOptions = {}) {
  return repo.createProvider(getDatabase(), SYSTEM, {
    slug: options.slug ?? "test-funder",
    officialName: options.officialName ?? "Test Funder",
    providerTypeSlug: options.providerTypeSlug ?? "foundation",
    officialWebsiteUrl: options.website ?? "https://funder.example.com",
    countryCode: "NG",
  });
}

export interface DraftOptions {
  readonly slug?: string;
  readonly title?: string;
  readonly summary?: string;
  readonly description?: string;
  readonly providerId: string;
  readonly closesAt?: Date | null;
  readonly opensAt?: Date | null;
  readonly rollingDeadline?: boolean;
  readonly categorySlugs?: readonly string[];
  readonly countryCodes?: readonly string[];
  readonly beneficiaryTypeSlugs?: readonly string[];
  readonly requiredDocumentSlugs?: readonly string[];
  readonly applicationUrl?: string | null;
  readonly opportunityType?: Opportunity["opportunityType"];
  readonly financialInstrument?: Opportunity["financialInstrument"];
  readonly fundingMinMinor?: number | null;
  readonly fundingMaxMinor?: number | null;
  readonly currencyCode?: string | null;
  readonly fundingStructure?: Opportunity["fundingStructure"];
}

export async function makeDraft(options: DraftOptions): Promise<Opportunity> {
  return repo.createOpportunity(getDatabase(), SYSTEM, {
    slug: options.slug ?? "test-grant",
    title: options.title ?? "Test grant",
    summary: options.summary ?? "A test grant summary.",
    description: options.description ?? "A test grant description.",
    providerId: options.providerId,
    opportunityType: options.opportunityType ?? "grant",
    financialInstrument:
      options.financialInstrument ??
      (options.opportunityType && options.opportunityType !== "grant" ? null : "grant"),
    opensAt: options.opensAt ?? null,
    fundingMinMinor: options.fundingMinMinor ?? null,
    fundingMaxMinor: options.fundingMaxMinor ?? null,
    currencyCode: options.currencyCode ?? null,
    fundingStructure: options.fundingStructure ?? "grant",
    closesAt: options.closesAt ?? new Date("2099-01-31T23:59:59Z"),
    ...(options.rollingDeadline ? { rollingDeadline: true } : {}),
    categorySlugs: options.categorySlugs ?? ["grants"],
    countryCodes: options.countryCodes ?? ["NG"],
    beneficiaryTypeSlugs: options.beneficiaryTypeSlugs ?? ["startups"],
    requiredDocumentSlugs: options.requiredDocumentSlugs ?? ["registration-certificate"],
    applicationUrl: options.applicationUrl ?? "https://funder.example.com/apply",
  });
}

/** Adds a source, accepts it, and walks the record through review to published. */
export async function publishOpportunity(
  opportunityId: string,
  reviewerId: string,
  sourceUrl = "https://funder.example.com/test-grant",
): Promise<Opportunity> {
  const db = getDatabase();
  const source = await repo.addSource(db, SYSTEM, {
    opportunityId,
    sourceUrl,
    sourceTitle: "Official programme page",
    sourceType: "provider_page",
  });

  await repo.acceptSource(db, SYSTEM, {
    sourceId: source.id,
    reviewerUserId: reviewerId,
    note: "Checked the official page.",
  });

  await repo.transitionOpportunityStatus(db, SYSTEM, {
    opportunityId,
    toStatus: "pending_review",
    actorType: "user",
    actorUserId: reviewerId,
  });
  await repo.transitionOpportunityStatus(db, SYSTEM, {
    opportunityId,
    toStatus: "verified",
    actorType: "user",
    actorUserId: reviewerId,
  });
  return repo.transitionOpportunityStatus(db, SYSTEM, {
    opportunityId,
    toStatus: "published",
    actorType: "user",
    actorUserId: reviewerId,
  });
}

export interface PublishedOptions extends Omit<DraftOptions, "providerId"> {
  readonly provider?: ProviderOptions;
  readonly reviewerEmail?: string;
}

export async function makePublishedOpportunity(
  options: PublishedOptions = {},
): Promise<{ opportunity: Opportunity; providerId: string; reviewerId: string }> {
  const provider = await makeProvider(options.provider);
  const reviewerId = await makeReviewer(options.reviewerEmail ?? "reviewer@example.com");
  const draft = await makeDraft({ ...options, providerId: provider.id });
  const opportunity = await publishOpportunity(draft.id, reviewerId);
  return { opportunity, providerId: provider.id, reviewerId };
}
