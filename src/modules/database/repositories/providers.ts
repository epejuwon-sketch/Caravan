import "server-only";

import { and, asc, eq, ne, sql } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import { requireSystemContext, type AccessContext } from "@/modules/auth/access";

import type { Database } from "../client";
import {
  fundingCategories,
  fundingProviders,
  providerSources,
  type EvidenceSourceType,
  type FundingCategory,
  type FundingProvider,
  type ProviderSource,
  type ProviderStatus,
  type ProviderVerificationStatus,
} from "../schema";

/**
 * Lowercased, punctuation-free form of a provider name. The database enforces
 * that the stored value equals this expression, so duplicate detection cannot
 * drift from the row it describes.
 */
export function normaliseProviderName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

export interface CreateProviderInput {
  readonly slug: string;
  readonly officialName: string;
  readonly displayName?: string;
  readonly providerTypeSlug: string;
  readonly officialWebsiteUrl: string;
  readonly contactUrl?: string | null;
  readonly countryCode?: string | null;
  readonly description?: string | null;
  readonly geographicCoverage?: string | null;
  readonly status?: ProviderStatus;
  readonly verificationStatus?: ProviderVerificationStatus;
}

/**
 * Provider creation is an internal operation. There is no public or member
 * path that may create a provider record, and the caller must be an explicit
 * internal context.
 */
export async function createProvider(
  db: Database,
  context: AccessContext,
  input: CreateProviderInput,
): Promise<FundingProvider> {
  const internal = requireSystemContext(context, ["admin_console", "discovery"]);

  // Discovery may add an unverified provider so a draft has something to point
  // at. It may not assert a verification state, and it may not manage the
  // provider afterwards.
  if (
    internal.purpose === "discovery" &&
    input.verificationStatus !== undefined &&
    input.verificationStatus !== "unverified"
  ) {
    throw new AppError("Discovery cannot set a provider verification status.", {
      code: "FORBIDDEN",
    });
  }

  const officialName = input.officialName.trim();
  const [row] = await db
    .insert(fundingProviders)
    .values({
      slug: input.slug,
      officialName,
      normalisedName: normaliseProviderName(officialName),
      displayName: (input.displayName ?? officialName).trim(),
      providerTypeSlug: input.providerTypeSlug,
      officialWebsiteUrl: input.officialWebsiteUrl,
      contactUrl: input.contactUrl ?? null,
      countryCode: input.countryCode ?? null,
      description: input.description ?? null,
      geographicCoverage: input.geographicCoverage ?? null,
      ...(input.status ? { status: input.status } : {}),
      ...(input.verificationStatus
        ? { verificationStatus: input.verificationStatus }
        : internal.purpose === "discovery"
          ? { verificationStatus: "unverified" as const }
          : {}),
    })
    .returning();

  if (!row) throw new AppError("Provider insert returned no row.", { code: "INTERNAL" });
  return row;
}

export interface UpdateProviderInput {
  readonly officialName?: string;
  readonly displayName?: string;
  readonly providerTypeSlug?: string;
  readonly officialWebsiteUrl?: string;
  readonly contactUrl?: string | null;
  readonly countryCode?: string | null;
  readonly description?: string | null;
  readonly geographicCoverage?: string | null;
  readonly status?: ProviderStatus;
  readonly verificationStatus?: ProviderVerificationStatus;
  readonly lastVerifiedAt?: Date | null;
  readonly duplicateOfProviderId?: string | null;
}

export async function updateProvider(
  db: Database,
  context: AccessContext,
  providerId: string,
  input: UpdateProviderInput,
): Promise<FundingProvider> {
  requireSystemContext(context, ["admin_console"]);

  const officialName = input.officialName?.trim();
  const [row] = await db
    .update(fundingProviders)
    .set({
      ...(officialName
        ? { officialName, normalisedName: normaliseProviderName(officialName) }
        : {}),
      ...(input.displayName !== undefined
        ? { displayName: input.displayName.trim() }
        : {}),
      ...(input.providerTypeSlug !== undefined
        ? { providerTypeSlug: input.providerTypeSlug }
        : {}),
      ...(input.officialWebsiteUrl !== undefined
        ? { officialWebsiteUrl: input.officialWebsiteUrl }
        : {}),
      ...(input.contactUrl !== undefined ? { contactUrl: input.contactUrl } : {}),
      ...(input.countryCode !== undefined ? { countryCode: input.countryCode } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.geographicCoverage !== undefined
        ? { geographicCoverage: input.geographicCoverage }
        : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.verificationStatus !== undefined
        ? { verificationStatus: input.verificationStatus }
        : {}),
      ...(input.lastVerifiedAt !== undefined
        ? { lastVerifiedAt: input.lastVerifiedAt }
        : {}),
      ...(input.duplicateOfProviderId !== undefined
        ? { duplicateOfProviderId: input.duplicateOfProviderId }
        : {}),
      ...(input.status === "archived"
        ? { archivedAt: sql`coalesce(${fundingProviders.archivedAt}, now())` }
        : input.status !== undefined
          ? { archivedAt: null }
          : {}),
    })
    .where(eq(fundingProviders.id, providerId))
    .returning();

  if (!row) throw new AppError("Provider not found.", { code: "NOT_FOUND" });
  return row;
}

/**
 * Management read. Provider rows carry review metadata (`duplicate_of`,
 * `verification_status`) that must not be exposed to a public request, so the
 * catalogue uses its own projection instead of this function.
 */
export async function findProviderById(
  db: Database,
  context: AccessContext,
  providerId: string,
): Promise<FundingProvider | undefined> {
  requireSystemContext(context, ["admin_console"]);

  const [row] = await db
    .select()
    .from(fundingProviders)
    .where(eq(fundingProviders.id, providerId))
    .limit(1);
  return row;
}

export async function findProviderBySlug(
  db: Database,
  context: AccessContext,
  slug: string,
): Promise<FundingProvider | undefined> {
  requireSystemContext(context, ["admin_console"]);

  const [row] = await db
    .select()
    .from(fundingProviders)
    .where(eq(fundingProviders.slug, slug))
    .limit(1);
  return row;
}

export interface ListProvidersFilter {
  readonly status?: ProviderStatus;
  readonly countryCode?: string;
  readonly providerTypeSlug?: string;
}

export async function listProviders(
  db: Database,
  context: AccessContext,
  filter: ListProvidersFilter = {},
): Promise<FundingProvider[]> {
  requireSystemContext(context, ["admin_console"]);

  const conditions = [];
  if (filter.status) conditions.push(eq(fundingProviders.status, filter.status));
  if (filter.countryCode)
    conditions.push(eq(fundingProviders.countryCode, filter.countryCode));
  if (filter.providerTypeSlug)
    conditions.push(eq(fundingProviders.providerTypeSlug, filter.providerTypeSlug));

  const query = db.select().from(fundingProviders);
  const filtered = conditions.length > 0 ? query.where(and(...conditions)) : query;
  return filtered.orderBy(asc(fundingProviders.officialName));
}

export interface ProviderDuplicateInput {
  readonly officialName: string;
  readonly officialWebsiteUrl?: string;
  readonly excludeProviderId?: string;
}

/**
 * Finds likely duplicates. A match is flagged for human review; nothing is
 * merged, because two similarly named organisations can be unrelated.
 */
export async function findProviderDuplicates(
  db: Database,
  context: AccessContext,
  input: ProviderDuplicateInput,
): Promise<FundingProvider[]> {
  requireSystemContext(context, ["admin_console"]);

  const conditions = [
    eq(fundingProviders.normalisedName, normaliseProviderName(input.officialName)),
  ];
  if (input.excludeProviderId) {
    conditions.push(ne(fundingProviders.id, input.excludeProviderId));
  }

  const byName = await db
    .select()
    .from(fundingProviders)
    .where(and(...conditions))
    .limit(10);

  if (byName.length > 0 || !input.officialWebsiteUrl) return byName;

  return db
    .select()
    .from(fundingProviders)
    .where(eq(fundingProviders.officialWebsiteUrl, input.officialWebsiteUrl))
    .limit(10);
}

export interface AddProviderSourceInput {
  readonly providerId: string;
  readonly sourceUrl: string;
  readonly sourceTitle: string;
  readonly sourceType: EvidenceSourceType;
  readonly retrievedAt: Date;
  readonly lastCheckedAt: Date;
}

export async function addProviderSource(
  db: Database,
  context: AccessContext,
  input: AddProviderSourceInput,
): Promise<ProviderSource> {
  requireSystemContext(context, ["admin_console"]);

  const [row] = await db
    .insert(providerSources)
    .values({
      providerId: input.providerId,
      sourceUrl: input.sourceUrl,
      sourceTitle: input.sourceTitle.trim(),
      sourceType: input.sourceType,
      retrievedAt: input.retrievedAt,
      lastCheckedAt: input.lastCheckedAt,
    })
    .returning();

  if (!row)
    throw new AppError("Provider source insert returned no row.", { code: "INTERNAL" });
  return row;
}

export async function listProviderSources(
  db: Database,
  context: AccessContext,
  providerId: string,
): Promise<ProviderSource[]> {
  requireSystemContext(context, ["admin_console"]);

  return db
    .select()
    .from(providerSources)
    .where(eq(providerSources.providerId, providerId))
    .orderBy(asc(providerSources.retrievedAt));
}

export async function listActiveFundingCategories(
  db: Database,
): Promise<FundingCategory[]> {
  return db
    .select()
    .from(fundingCategories)
    .where(eq(fundingCategories.isActive, true))
    .orderBy(asc(fundingCategories.sortOrder));
}

export async function findFundingCategory(
  db: Database,
  slug: string,
): Promise<FundingCategory | undefined> {
  const [row] = await db
    .select()
    .from(fundingCategories)
    .where(eq(fundingCategories.slug, slug))
    .limit(1);
  return row;
}
