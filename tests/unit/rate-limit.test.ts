import { afterEach, describe, expect, it } from "vitest";

import {
  checkRateLimit,
  clientKey,
  MemoryRateLimitStore,
  rateLimitHeaders,
} from "@/lib/rate-limit";

describe("checkRateLimit", () => {
  it("allows requests up to the limit", async () => {
    const store = new MemoryRateLimitStore();
    const base = { key: "ip-1", limit: 3, windowMs: 60_000, store, now: 1_000 };

    const first = await checkRateLimit(base);
    const second = await checkRateLimit(base);
    const third = await checkRateLimit(base);

    expect([first.allowed, second.allowed, third.allowed]).toEqual([true, true, true]);
    expect(third.remaining).toBe(0);
  });

  it("blocks requests beyond the limit", async () => {
    const store = new MemoryRateLimitStore();
    const base = { key: "ip-2", limit: 2, windowMs: 60_000, store, now: 5_000 };

    await checkRateLimit(base);
    await checkRateLimit(base);
    const blocked = await checkRateLimit(base);

    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("resets after the window elapses", async () => {
    const store = new MemoryRateLimitStore();
    const base = { key: "ip-3", limit: 1, windowMs: 1_000, store };

    const first = await checkRateLimit({ ...base, now: 10_000 });
    const blocked = await checkRateLimit({ ...base, now: 10_500 });
    const reset = await checkRateLimit({ ...base, now: 11_001 });

    expect(first.allowed).toBe(true);
    expect(blocked.allowed).toBe(false);
    expect(reset.allowed).toBe(true);
  });

  it("isolates keys from each other", async () => {
    const store = new MemoryRateLimitStore();
    const now = 20_000;

    await checkRateLimit({ key: "a", limit: 1, windowMs: 60_000, store, now });
    const other = await checkRateLimit({
      key: "b",
      limit: 1,
      windowMs: 60_000,
      store,
      now,
    });

    expect(other.allowed).toBe(true);
  });
});

describe("rateLimitHeaders", () => {
  it("includes retry-after only when blocked", () => {
    const allowed = rateLimitHeaders({
      allowed: true,
      limit: 10,
      remaining: 9,
      resetAt: 60_000,
      retryAfterSeconds: 1,
    });
    const blocked = rateLimitHeaders({
      allowed: false,
      limit: 10,
      remaining: 0,
      resetAt: 60_000,
      retryAfterSeconds: 30,
    });

    expect(allowed["retry-after"]).toBeUndefined();
    expect(blocked["retry-after"]).toBe("30");
    expect(blocked["ratelimit-remaining"]).toBe("0");
  });
});

describe("clientKey", () => {
  const original = process.env.TRUST_PROXY_HEADERS;
  afterEach(() => {
    if (original === undefined) delete process.env.TRUST_PROXY_HEADERS;
    else process.env.TRUST_PROXY_HEADERS = original;
  });

  it("uses the first forwarded address when a proxy is trusted", () => {
    process.env.TRUST_PROXY_HEADERS = "true";
    const request = new Request("http://localhost/", {
      headers: { "x-forwarded-for": "203.0.113.7, 10.0.0.1" },
    });
    expect(clientKey(request)).toBe("203.0.113.7");
  });

  it("ignores forwarding headers a caller could have written itself", () => {
    delete process.env.TRUST_PROXY_HEADERS;
    const request = new Request("http://localhost/", {
      headers: { "x-forwarded-for": "203.0.113.7", "x-real-ip": "203.0.113.8" },
    });
    expect(clientKey(request)).toBe("untrusted-address");
  });

  it("refuses a header value that is not an address", () => {
    process.env.TRUST_PROXY_HEADERS = "true";
    const request = new Request("http://localhost/", {
      headers: { "x-forwarded-for": "not-an-address; drop table" },
    });
    expect(clientKey(request)).toBe("untrusted-address");
  });

  it("falls back to a stable marker when no address is present", () => {
    process.env.TRUST_PROXY_HEADERS = "true";
    const request = new Request("http://localhost/");
    expect(clientKey(request)).toBe("untrusted-address");
  });
});
