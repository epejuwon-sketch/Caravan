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
}

const DETAIL_PATH =
  /(grant|funding|opportunit|programme|program|scholarship|fellowship|competition|accelerat|incubat|award|apply|call-for)/i;
const DETAIL_TEXT =
  /(grant|funding|opportunit|programme|scholarship|fellowship|competition|accelerat|incubat|award|apply|call for)/i;

function isDetailLink(href: string, text: string): boolean {
  if (DETAIL_TEXT.test(text)) return true;
  try {
    const url = new URL(href);
    return DETAIL_PATH.test(url.pathname);
  } catch {
    return false;
  }
}

export interface DiscoverInput {
  readonly content: string;
  readonly url: string;
  readonly contentType: string | null;
  readonly maxItems: number;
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
  for (const link of html.links) {
    if (seen.has(link.href)) continue;
    if (!isDetailLink(link.href, link.text)) continue;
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
  };
}
