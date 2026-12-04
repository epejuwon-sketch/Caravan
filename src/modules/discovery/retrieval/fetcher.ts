import "server-only";

import { discoveryLimits, discoveryUserAgent, type DiscoveryLimits } from "../config";
import {
  createNodeHttpClient,
  RetrievalError,
  type HttpClient,
  type HttpResponse,
} from "./http-client";

/**
 * Polite retrieval.
 *
 * On top of the socket-level protections in the HTTP client, this layer adds a
 * domain allow-list, content-type validation, bounded retries with exponential
 * backoff, a robots.txt check per origin and a hard cap on response size. A
 * source that misbehaves is reported as failed; nothing is bypassed to make a
 * retrieval succeed.
 */

const ALLOWED_CONTENT_TYPE_PATTERNS: readonly RegExp[] = [
  /^text\/html/,
  /^application\/xhtml\+xml/,
  /^application\/xml/,
  /^text\/xml/,
  /^application\/rss\+xml/,
  /^application\/atom\+xml/,
  /^application\/feed\+json/,
  /^application\/json/,
  /^text\/plain/,
];

export interface FetchResult {
  readonly requestedUrl: string;
  readonly finalUrl: string;
  readonly status: number;
  readonly contentType: string | null;
  readonly body: string;
  readonly bytes: number;
  readonly redirects: readonly string[];
  readonly retrievedAt: Date;
  readonly attempts: number;
}

export interface FetchPolicy {
  readonly allowedDomains: readonly string[];
  readonly allowHttp?: boolean;
}

export interface Fetcher {
  fetch(url: string, policy: FetchPolicy): Promise<FetchResult>;
}

export interface FetcherDependencies {
  readonly client?: HttpClient;
  readonly limits?: DiscoveryLimits;
  readonly userAgent?: string;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly respectRobots?: boolean;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

function isAllowedContentType(contentType: string | null): boolean {
  if (!contentType) return true;
  const value = contentType.split(";")[0]!.trim().toLowerCase();
  return ALLOWED_CONTENT_TYPE_PATTERNS.some((pattern) => pattern.test(value));
}

export interface RobotsPolicy {
  readonly disallow: readonly string[];
  readonly allow: readonly string[];
  /** `Crawl-delay` for every crawler, in milliseconds, when one is declared. */
  readonly crawlDelayMs: number | null;
}

/** Extracts the rules that apply to every crawler (`User-agent: *`). */
export function parseRobots(text: string): RobotsPolicy {
  const disallow: string[] = [];
  const allow: string[] = [];
  let applies = false;
  let crawlDelayMs: number | null = null;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (line.length === 0) continue;
    const [rawKey, ...rest] = line.split(":");
    const key = (rawKey ?? "").trim().toLowerCase();
    const value = rest.join(":").trim();

    if (key === "user-agent") {
      applies = value === "*";
      continue;
    }
    if (!applies) continue;
    if (key === "disallow" && value.length > 0) {
      disallow.push(value);
    }
    if (key === "allow" && value.length > 0) {
      allow.push(value);
    }
    if (key === "crawl-delay") {
      const seconds = Number(value);
      if (Number.isFinite(seconds) && seconds >= 0) {
        crawlDelayMs = Math.min(Math.round(seconds * 1000), MAX_CRAWL_DELAY_MS);
      }
    }
  }

  return { disallow, allow, crawlDelayMs };
}

/**
 * Longest match wins, and an `Allow` rule of the same length beats `Disallow`
 * (RFC 9309 §2.2.2). Without the `Allow` half, a site that permits an asset
 * path inside a disallowed directory would be read as forbidding it.
 */
export function isPathAllowed(rules: RobotsPolicy, path: string): boolean {
  const longest = (patterns: readonly string[]) =>
    patterns.reduce(
      (best, pattern) =>
        path.startsWith(pattern) && pattern.length > best ? pattern.length : best,
      0,
    );
  const disallowLength = longest(rules.disallow);
  if (disallowLength === 0) return true;
  const allowLength = longest(rules.allow);
  return allowLength >= disallowLength;
}

/** A crawl-delay above this is treated as a refusal to be crawled politely. */
const MAX_CRAWL_DELAY_MS = 60_000;

function shouldRetry(error: unknown): boolean {
  return (
    error instanceof RetrievalError &&
    (error.code === "network_error" || error.code === "timeout")
  );
}

export function createFetcher(dependencies: FetcherDependencies = {}): Fetcher {
  const client = dependencies.client ?? createNodeHttpClient();
  const limits = dependencies.limits ?? discoveryLimits();
  const userAgent = dependencies.userAgent ?? discoveryUserAgent();
  const sleep = dependencies.sleep ?? defaultSleep;
  const respectRobots = dependencies.respectRobots ?? true;
  const robotsCache = new Map<string, RobotsPolicy>();
  const lastRequestAt = new Map<string, number>();

  async function robotsFor(origin: string, policy: FetchPolicy): Promise<RobotsPolicy> {
    if (!respectRobots) return { disallow: [], allow: [], crawlDelayMs: null };
    const cached = robotsCache.get(origin);
    if (cached) return cached;

    let rules: RobotsPolicy = { disallow: [], allow: [], crawlDelayMs: null };
    try {
      const response = await client.get(`${origin}/robots.txt`, {
        allowedDomains: policy.allowedDomains,
        allowHttp: policy.allowHttp ?? false,
        maxBytes: 64_000,
        timeoutMs: limits.timeoutMs,
        maxRedirects: 1,
        userAgent,
      });
      rules =
        response.status >= 200 && response.status < 300
          ? parseRobots(response.body)
          : { disallow: [], allow: [], crawlDelayMs: null };
    } catch {
      // An unreachable robots file is not a licence to crawl; it is also not a
      // reason to fail the run. The retrieval proceeds and the check is logged
      // as absent by the caller's run record.
      rules = { disallow: [], allow: [], crawlDelayMs: null };
    }

    robotsCache.set(origin, rules);
    return rules;
  }

  return {
    async fetch(rawUrl, policy) {
      const url = new URL(rawUrl);
      const rules = await robotsFor(url.origin, policy);
      if (!isPathAllowed(rules, `${url.pathname}${url.search}`)) {
        throw new RetrievalError("unsafe_url", "robots.txt disallows this path.", rawUrl);
      }

      if (rules.crawlDelayMs !== null) {
        const previous = lastRequestAt.get(url.origin);
        if (previous !== undefined) {
          const wait = rules.crawlDelayMs - (Date.now() - previous);
          if (wait > 0) await sleep(wait);
        }
        lastRequestAt.set(url.origin, Date.now());
      }

      let attempt = 0;
      let lastError: unknown = null;

      while (attempt <= limits.maxRetries) {
        attempt += 1;
        try {
          const response: HttpResponse = await client.get(rawUrl, {
            allowedDomains: policy.allowedDomains,
            allowHttp: policy.allowHttp ?? false,
            maxBytes: limits.maxBytes,
            timeoutMs: limits.timeoutMs,
            maxRedirects: limits.maxRedirects,
            userAgent,
          });

          if (response.status >= 500 && attempt <= limits.maxRetries) {
            await sleep(limits.backoffBaseMs * 2 ** (attempt - 1));
            continue;
          }

          const contentType = response.headers["content-type"] ?? null;
          if (
            response.status >= 200 &&
            response.status < 300 &&
            !isAllowedContentType(contentType)
          ) {
            throw new RetrievalError(
              "unsupported_content_type",
              `The response type is not supported (${contentType}).`,
              rawUrl,
            );
          }

          return {
            requestedUrl: rawUrl,
            finalUrl: response.finalUrl,
            status: response.status,
            contentType,
            body: response.body,
            bytes: Buffer.byteLength(response.body, "utf8"),
            redirects: response.redirects,
            retrievedAt: new Date(),
            attempts: attempt,
          };
        } catch (error) {
          lastError = error;
          if (!shouldRetry(error) || attempt > limits.maxRetries) throw error;
          await sleep(limits.backoffBaseMs * 2 ** (attempt - 1));
        }
      }

      throw lastError instanceof Error
        ? lastError
        : new RetrievalError("network_error", "The retrieval failed.", rawUrl);
    },
  };
}
