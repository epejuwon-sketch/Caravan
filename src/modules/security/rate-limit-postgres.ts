import "server-only";

import { createHash } from "node:crypto";

import { lt, sql } from "drizzle-orm";

import type { RateLimitEntry, RateLimitStore } from "@/lib/rate-limit";
import { getDatabase, type Database } from "@/modules/database/client";
import { rateLimitCounters } from "@/modules/database/schema";

/**
 * Shared rate-limit counters in PostgreSQL.
 *
 * The increment is one statement, so two instances incrementing the same bucket
 * cannot both read the same count. PostgreSQL is already a hard dependency of
 * every request that needs limiting, which keeps the operational surface small.
 */
/** Bucket keys carry a caller address, so only their digest is stored. */
function bucketDigest(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

export class PostgresRateLimitStore implements RateLimitStore {
  constructor(private readonly db: Database) {}

  async increment(key: string, windowMs: number, now: number): Promise<RateLimitEntry> {
    const resetAt = new Date(now + windowMs);
    const nowIso = new Date(now).toISOString();
    const resetIso = resetAt.toISOString();
    const [row] = await this.db
      .insert(rateLimitCounters)
      .values({ bucketKey: bucketDigest(key), count: 1, resetAt })
      .onConflictDoUpdate({
        target: rateLimitCounters.bucketKey,
        set: {
          count: sql`case when ${rateLimitCounters.resetAt} <= ${nowIso}::timestamptz then 1 else ${rateLimitCounters.count} + 1 end`,
          resetAt: sql`case when ${rateLimitCounters.resetAt} <= ${nowIso}::timestamptz then ${resetIso}::timestamptz else ${rateLimitCounters.resetAt} end`,
        },
      })
      .returning({ count: rateLimitCounters.count, resetAt: rateLimitCounters.resetAt });

    if (!row) throw new Error("Rate limit upsert returned no row.");
    return { count: row.count, resetAt: row.resetAt.getTime() };
  }

  async reset(key: string): Promise<void> {
    await this.db
      .delete(rateLimitCounters)
      .where(sql`${rateLimitCounters.bucketKey} = ${bucketDigest(key)}`);
  }

  /** Removes long-expired buckets; called probabilistically by the limiter. */
  async prune(now: number): Promise<void> {
    await this.db
      .delete(rateLimitCounters)
      .where(lt(rateLimitCounters.resetAt, new Date(now - 3_600_000)));
  }

  async ping(): Promise<boolean> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(rateLimitCounters);
    return typeof row?.count === "number";
  }
}

export function createPostgresRateLimitStore(): PostgresRateLimitStore {
  return new PostgresRateLimitStore(getDatabase());
}
