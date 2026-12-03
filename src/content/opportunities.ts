/**
 * Public opportunity catalogue.
 *
 * The catalogue is intentionally empty until the opportunity registry and its
 * verification workflow ship (P06). Sample or invented records are never added
 * here: the public page must show an honest empty state instead.
 */
export interface PublishedOpportunity {
  readonly id: string;
  readonly title: string;
  readonly funder: string;
  readonly sourceUrl: string;
  readonly category: string;
  readonly amount: string | null;
  readonly currency: string | null;
  readonly closesAt: string | null;
  readonly lastCheckedAt: string;
  readonly verificationStatus: "VERIFIED" | "PUBLISHED";
}

export const PUBLISHED_OPPORTUNITIES: readonly PublishedOpportunity[] = [];

export function listPublishedOpportunities(
  category?: string,
): readonly PublishedOpportunity[] {
  if (!category) return PUBLISHED_OPPORTUNITIES;
  return PUBLISHED_OPPORTUNITIES.filter((entry) => entry.category === category);
}
