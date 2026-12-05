import "server-only";

import type { Database } from "@/modules/database/client";
import {
  searchPublishedOpportunities,
  type SearchPublishedOptions,
} from "@/modules/database/repositories/opportunities";

/**
 * The feed ULTRON reads.
 *
 * It is the public catalogue and nothing else: published rows only, no
 * applicant records, no documents, no draft or review-queue state. Fields are
 * copied explicitly rather than spread, so a new column on the opportunity
 * table cannot leak into the feed by accident.
 */
export interface UltronFeedItem {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly provider: string;
  readonly summary: string;
  readonly type: string;
  readonly opensAt: string | null;
  readonly closesAt: string | null;
  readonly rollingDeadline: boolean;
  readonly currency: string | null;
  readonly amountMin: number | null;
  readonly amountMax: number | null;
  readonly amountFixed: number | null;
  readonly lastCheckedAt: string | null;
  readonly publishedAt: string | null;
}

export interface UltronFeedPage {
  readonly items: UltronFeedItem[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

export const ULTRON_FEED_MAX_PAGE = 50;

function iso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

export async function readPublishedFeed(
  db: Database,
  options: Pick<SearchPublishedOptions, "limit" | "offset" | "countryCode"> = {},
): Promise<UltronFeedPage> {
  const result = await searchPublishedOpportunities(db, {
    limit: Math.min(Math.max(options.limit ?? 25, 1), ULTRON_FEED_MAX_PAGE),
    offset: Math.max(options.offset ?? 0, 0),
    ...(options.countryCode ? { countryCode: options.countryCode } : {}),
  });

  return {
    items: result.items.map((item) => ({
      id: item.id,
      slug: item.slug,
      title: item.title,
      provider: item.providerName,
      summary: item.summary,
      type: item.opportunityType,
      opensAt: iso(item.opensAt),
      closesAt: iso(item.closesAt),
      rollingDeadline: item.rollingDeadline,
      currency: item.currencyCode,
      amountMin: item.fundingMinMinor,
      amountMax: item.fundingMaxMinor,
      amountFixed: item.fixedAwardMinor,
      lastCheckedAt: iso(item.lastSourceCheckedAt),
      publishedAt: iso(item.publishedAt),
    })),
    total: result.total,
    limit: result.limit,
    offset: result.offset,
  };
}
