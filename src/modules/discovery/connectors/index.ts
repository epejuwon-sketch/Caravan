import { parseFeed, parseSitemap } from "../parsers/feed";
import { parseHtml } from "../parsers/html";
import { normaliseWhitespace } from "../normalisation/text";

/**
 * Connectors turn a retrieved document into zero or more candidate documents.
 *
 * A connector reports the method it actually used. It never claims a format it
 * did not parse, and a listing page only yields links that look like programme
 * pages; those links are fetched separately by the pipeline, so the connector
 * itself performs no network work.
 */

export type ConnectorMethod = "rss" | "atom" | "json_feed" | "html" | "xml" | "text";
export type ConnectorStrategy = "feed_items" | "listing_page" | "single_page";

export interface ConnectorDocument {
  readonly url: string;
  readonly title: string | null;
  readonly summary: string | null;
  readonly publishedAt: string | null;
  readonly updatedAt: string | null;
}

export interface ConnectorResult {
  readonly method: ConnectorMethod;
  readonly documents: readonly ConnectorDocument[];
  readonly feedTitle: string | null;
  readonly warnings: readonly string[];
  /**
   * Links the publisher rule refused. Reported so a run explains what it did
   * not follow; they are never fetched.
   */
  readonly filteredOut: readonly string[];
}

const DETAIL_PATH =
  /(grant|funding|opportunit|programme|program|scholarship|fellowship|competition|accelerat|incubat|award|apply|call-for)/i;
const DETAIL_TEXT =
  /(grant|funding|opportunit|programme|scholarship|fellowship|competition|accelerat|incubat|award|apply|call for)/i;

const SKIP_LINK = /^(skip|jump)\s+to\b/i;

function sameDocument(a: URL, b: URL): boolean {
  const trim = (path: string) => path.replace(/\/+$/, "");
  return (
    a.origin === b.origin &&
    trim(a.pathname) === trim(b.pathname) &&
    a.search === b.search
  );
}

/**
 * Decides whether a link on a listing page leads to a separate programme page.
 *
 * Skip links, in-page anchors and links back to the listing itself are rejected:
 * they resolve to the page already retrieved, so following them would spend a
 * retrieval slot and extract the listing as if it were an opportunity.
 */
function parsePair(href: string, listingUrl: string): { url: URL; listing: URL } | null {
  try {
    return { url: new URL(href), listing: new URL(listingUrl) };
  } catch {
    return null;
  }
}

/** Structural checks that apply to every listing link, rule or not. */
function isFollowableLink(href: string, text: string, listingUrl: string): boolean {
  if (href.trim().startsWith("#")) return false;
  if (SKIP_LINK.test(text.trim())) return false;
  const pair = parsePair(href, listingUrl);
  if (!pair) return false;
  return !sameDocument(pair.url, pair.listing);
}

/**
 * The generic heuristic, used when a source has no publisher rule. Text and
 * path both have to look like a programme; a rule replaces this heuristic with
 * the publisher's own URL structure.
 */
function isDetailLink(href: string, text: string, listingUrl: string): boolean {
  if (!isFollowableLink(href, text, listingUrl)) return false;
  const pair = parsePair(href, listingUrl);
  if (!pair) return false;
  if (DETAIL_TEXT.test(text)) return true;
  return DETAIL_PATH.test(pair.url.pathname);
}

export interface DiscoverInput {
  readonly content: string;
  readonly url: string;
  readonly contentType: string | null;
  readonly maxItems: number;
  /**
   * Publisher-specific link selection. When present it replaces the generic
   * text/path heuristic, because a publisher rule encodes the site's own URL
   * structure. The allow-list check still happens before any fetch.
   */
  readonly linkFilter?: (url: string) => boolean;
}

export function discoverDocuments(
  method: ConnectorMethod,
  strategy: ConnectorStrategy,
  input: DiscoverInput,
): ConnectorResult {
  if (method === "rss" || method === "atom" || method === "json_feed") {
    const feed = parseFeed(input.content, {
      url: input.url,
      contentType: input.contentType,
    });
    return {
      method: feed.method,
      feedTitle: feed.title,
      warnings: [],
      filteredOut: [],
      documents: feed.items
        .filter((item) => item.link !== null)
        .slice(0, input.maxItems)
        .map((item) => ({
          url: item.link!,
          title: item.title,
          summary: item.summary,
          publishedAt: item.publishedAt,
          updatedAt: item.updatedAt,
        })),
    };
  }

  if (method === "xml") {
    const locations = parseSitemap(input.content)
      .filter((loc) => DETAIL_PATH.test(loc))
      .slice(0, input.maxItems);
    return {
      method: "xml",
      feedTitle: null,
      warnings: [],
      filteredOut: [],
      documents: locations.map((loc) => ({
        url: loc,
        title: null,
        summary: null,
        publishedAt: null,
        updatedAt: null,
      })),
    };
  }

  if (method === "text") {
    return {
      method: "text",
      feedTitle: null,
      warnings: [],
      filteredOut: [],
      documents: [
        {
          url: input.url,
          title: null,
          summary: normaliseWhitespace(input.content).slice(0, 2000),
          publishedAt: null,
          updatedAt: null,
        },
      ],
    };
  }

  const html = parseHtml(input.content, input.url);

  if (strategy === "single_page") {
    return {
      method: "html",
      feedTitle: html.meta["og:site_name"] ?? null,
      warnings: [],
      filteredOut: [],
      documents: [
        {
          url: input.url,
          title: html.title,
          summary: html.meta["description"] ?? null,
          publishedAt: null,
          updatedAt: html.timeValues[0] ?? null,
        },
      ],
    };
  }

  const seen = new Set<string>();
  const documents: ConnectorDocument[] = [];
  const filteredOut: string[] = [];
  for (const link of html.links) {
    if (seen.has(link.href)) continue;
    if (!isFollowableLink(link.href, link.text, input.url)) continue;
    if (input.linkFilter) {
      if (!input.linkFilter(link.href)) {
        filteredOut.push(link.href);
        continue;
      }
    } else if (!isDetailLink(link.href, link.text, input.url)) {
      continue;
    }
    seen.add(link.href);
    documents.push({
      url: link.href,
      title: link.text.length > 0 ? link.text : null,
      summary: null,
      publishedAt: null,
      updatedAt: null,
    });
    if (documents.length >= input.maxItems) break;
  }

  return {
    method: "html",
    feedTitle: html.meta["og:site_name"] ?? null,
    warnings: documents.length === 0 ? ["no_listing_links_found"] : [],
    documents,
    filteredOut,
  };
}
