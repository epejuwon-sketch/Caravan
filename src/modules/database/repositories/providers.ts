import "server-only";

import { asc, eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";

import type { Database } from "../client";
import {
  fundingCategories,
  fundingProviders,
  type FundingCategory,
  type FundingProvider,
} from "../schema";

export interface CreateProviderInput {
  readonly slug: string;
  readonly officialName: string;
  readonly displayName?: string;
  readonly providerTypeSlug: string;
  readonly officialWebsiteUrl: string;
  readonly contactUrl?: string | null;
  readonly countryCode?: string | null;
  readonly description?: string | null;
}

export async function createProvider(
  db: Database,
  input: CreateProviderInput,
): Promise<FundingProvider> {
  const [row] = await db
    .insert(fundingProviders)
    .values({
      slug: input.slug,
      officialName: input.officialName.trim(),
      displayName: (input.displayName ?? input.officialName).trim(),
      providerTypeSlug: input.providerTypeSlug,
      officialWebsiteUrl: input.officialWebsiteUrl,
      contactUrl: input.contactUrl ?? null,
      countryCode: input.countryCode ?? null,
      description: input.description ?? null,
    })
    .returning();

  if (!row) throw new AppError("Provider insert returned no row.", { code: "INTERNAL" });
  return row;
}

export async function findProviderBySlug(
  db: Database,
  slug: string,
): Promise<FundingProvider | undefined> {
  const [row] = await db
    .select()
    .from(fundingProviders)
    .where(eq(fundingProviders.slug, slug))
    .limit(1);
  return row;
}

export async function listProviders(db: Database): Promise<FundingProvider[]> {
  return db.select().from(fundingProviders).orderBy(asc(fundingProviders.officialName));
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
