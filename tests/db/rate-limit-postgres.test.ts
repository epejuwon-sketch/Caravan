import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { checkRateLimit, RateLimitStoreUnavailableError } from "@/lib/rate-limit";
import { getDatabase, getSqlClient } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import { PostgresRateLimitStore } from "@/modules/security/rate-limit-postgres";

import { truncateRegistry } from "./registry-helpers";

beforeAll(async () => {
  await runMigrations(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
  await getDatabase().execute("delete from rate_limit_counters");
});

describe("shared rate-limit store", () => {
  it("increments atomically under concurrency", async () => {
    const store = new PostgresRateLimitStore(getDatabase());
    const now = Date.now();
    const results = await Promise.all(
      Array.from({ length: 25 }, () => store.increment("concurrent", 60_000, now)),
    );
    expect(results.map((entry) => entry.count).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 25 }, (_, index) => index + 1),
    );
    const [final] = await Promise.all([store.increment("concurrent", 60_000, now)]);
    expect(final?.count).toBe(26);
  });

  it("resets the counter when the window has elapsed", async () => {
    const store = new PostgresRateLimitStore(getDatabase());
    const start = 1_700_000_000_000;
    await store.increment("window", 1_000, start);
    const second = await store.increment("window", 1_000, start + 500);
    expect(second.count).toBe(2);
    const afterWindow = await store.increment("window", 1_000, start + 1_500);
    expect(afterWindow.count).toBe(1);
    expect(afterWindow.resetAt).toBe(start + 2_500);
  });

  it("reports reachability and removes long-expired buckets", async () => {
    const store = new PostgresRateLimitStore(getDatabase());
    await store.increment("stale", 1_000, Date.now() - 7_200_000);
    await store.prune(Date.now());
    expect(await store.ping()).toBe(true);
    const rows = await getSqlClient()<{ count: number }[]>`
      select count(*)::int as count from rate_limit_counters
    `;
    expect(rows[0]?.count).toBe(0);
  });

  it("keeps counting after a process restart", async () => {
    const now = Date.now();
    const first = new PostgresRateLimitStore(getDatabase());
    await first.increment("restart", 60_000, now);

    // A new instance stands in for a restarted process: nothing is cached
    // locally, so the count must come back from the shared table.
    const second = new PostgresRateLimitStore(getDatabase());
    const resumed = await second.increment("restart", 60_000, now + 1_000);
    expect(resumed.count).toBe(2);
  });

  it("fails closed for a sensitive bucket when the store throws", async () => {
    const broken = {
      increment: async () => {
        throw new Error("connection refused");
      },
      reset: async () => {},
      prune: async () => {},
      ping: async () => false,
    };
    await expect(
      checkRateLimit({
        key: "auth-signin:1.2.3.4",
        limit: 5,
        windowMs: 60_000,
        store: broken,
      }),
    ).rejects.toBeInstanceOf(RateLimitStoreUnavailableError);
  });

  it("keeps separate buckets independent", async () => {
    const store = new PostgresRateLimitStore(getDatabase());
    const now = Date.now();
    await store.increment("a", 60_000, now);
    const b = await store.increment("b", 60_000, now);
    expect(b.count).toBe(1);
  });
});
