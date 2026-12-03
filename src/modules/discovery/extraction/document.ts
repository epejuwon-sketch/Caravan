import { parseHtml } from "../parsers/html";
import { parseFeed } from "../parsers/feed";
import type { SourceDocument } from "./extract";

/**
 * Builds the extraction input from a fetched page.
 *
 * A detail page is read for its title, meta description, site name, links and
 * visible text. A feed item that was not fetched separately already carries its
 * summary, so the item itself is the document.
 */
export function documentFromHtml(html: string, url: string): SourceDocument {
  const parsed = parseHtml(html, url);
  return {
    url,
    title: parsed.meta["og:title"] ?? parsed.headings[0] ?? parsed.title,
    summary: parsed.meta["og:description"] ?? parsed.meta["description"] ?? null,
    text: parsed.text,
    siteName: parsed.meta["og:site_name"] ?? parsed.meta["application-name"] ?? null,
    publishedAt: parsed.meta["article:published_time"] ?? parsed.timeValues[0] ?? null,
    updatedAt: parsed.meta["article:modified_time"] ?? parsed.timeValues[1] ?? null,
    links: parsed.links,
  };
}

export function documentFromFeedItem(item: {
  readonly url: string;
  readonly title: string | null;
  readonly summary: string | null;
  readonly publishedAt: string | null;
  readonly updatedAt: string | null;
  readonly feedTitle: string | null;
}): SourceDocument {
  return {
    url: item.url,
    title: item.title,
    summary: item.summary,
    text: item.summary ?? "",
    siteName: item.feedTitle,
    publishedAt: item.publishedAt,
    updatedAt: item.updatedAt,
    links: [],
  };
}

export function documentFromText(text: string, url: string): SourceDocument {
  return {
    url,
    title: null,
    summary: text,
    text,
    siteName: null,
    publishedAt: null,
    updatedAt: null,
    links: [],
  };
}

/** Parses a feed and returns its title, for use as a provider hint. */
export function feedTitle(
  content: string,
  url: string,
  contentType: string | null,
): string | null {
  try {
    return parseFeed(content, { url, contentType }).title;
  } catch {
    return null;
  }
}
