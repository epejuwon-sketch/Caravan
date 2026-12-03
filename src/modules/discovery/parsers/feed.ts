import {
  childNodes,
  childText,
  firstChild,
  parseXml,
  textContent,
  XmlParseError,
  type XmlNode,
} from "./xml";
import { resolveUrl } from "../normalisation/url";

/**
 * Feed and structured-document readers.
 *
 * RSS, Atom and JSON Feed are parsed into the same small item shape so the
 * connector layer does not care which one a source publishes. A malformed
 * document raises rather than producing half an item, and a document that is
 * not a recognised feed is reported as such instead of being guessed at.
 */

export type FeedMethod = "rss" | "atom" | "json_feed";

export interface FeedItem {
  readonly title: string | null;
  readonly link: string | null;
  readonly summary: string | null;
  readonly publishedAt: string | null;
  readonly updatedAt: string | null;
  readonly externalId: string | null;
}

export interface ParsedFeed {
  readonly method: FeedMethod;
  readonly title: string | null;
  readonly items: readonly FeedItem[];
}

function stripHtml(input: string): string {
  return input
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function atomLink(node: XmlNode): string | null {
  const links = childNodes(node, "link");
  const alternate =
    links.find((link) => !link.attrs.rel || link.attrs.rel === "alternate") ?? links[0];
  return alternate?.attrs.href ?? null;
}

function parseRss(root: XmlNode): ParsedFeed {
  const channel = firstChild(root, "channel");
  if (!channel) throw new XmlParseError("RSS document has no channel.");
  const items = childNodes(channel, "item").map((item) => ({
    title: childText(item, "title") || null,
    link: childText(item, "link") || null,
    summary:
      stripHtml(childText(item, "description") || childText(item, "content:encoded")) ||
      null,
    publishedAt: childText(item, "pubDate") || childText(item, "dc:date") || null,
    updatedAt: childText(item, "dc:date") || null,
    externalId: childText(item, "guid") || null,
  }));
  return { method: "rss", title: childText(channel, "title") || null, items };
}

function parseAtom(root: XmlNode): ParsedFeed {
  const items = childNodes(root, "entry").map((entry) => ({
    title: childText(entry, "title") || null,
    link: atomLink(entry),
    summary:
      stripHtml(
        childText(entry, "summary") || textContent(firstChild(entry, "content")),
      ) || null,
    publishedAt: childText(entry, "published") || null,
    updatedAt: childText(entry, "updated") || null,
    externalId: childText(entry, "id") || null,
  }));
  return { method: "atom", title: childText(root, "title") || null, items };
}

interface JsonRecord {
  readonly [key: string]: unknown;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function jsonItem(record: JsonRecord): FeedItem {
  const link =
    asString(record.url) ??
    asString(record.external_url) ??
    asString(record.link) ??
    asString(record.permalink);
  const summary =
    asString(record.content_text) ??
    asString(record.summary) ??
    (asString(record.content_html) ? stripHtml(asString(record.content_html)!) : null) ??
    asString(record.description);
  return {
    title: asString(record.title) ?? asString(record.name),
    link,
    summary,
    publishedAt: asString(record.date_published) ?? asString(record.published),
    updatedAt: asString(record.date_modified) ?? asString(record.updated),
    externalId: asString(record.id) ?? null,
  };
}

function parseJsonFeed(content: string): ParsedFeed {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new XmlParseError("The document is not valid JSON.");
  }
  if (!parsed || typeof parsed !== "object") {
    throw new XmlParseError("The JSON document is not an object.");
  }
  const root = parsed as JsonRecord;
  const candidates = [root.items, root.results, root.data, root.entries];
  const list = candidates.find((value): value is unknown[] => Array.isArray(value));
  if (!list) throw new XmlParseError("The JSON document has no item list.");

  const items = list
    .filter((entry): entry is JsonRecord => Boolean(entry) && typeof entry === "object")
    .map(jsonItem)
    .filter((item) => item.link !== null || item.title !== null);

  return { method: "json_feed", title: asString(root.title), items };
}

export function looksLikeFeed(content: string, contentType?: string | null): boolean {
  const type = (contentType ?? "").toLowerCase();
  if (type.includes("rss") || type.includes("atom") || type.includes("json")) return true;
  const head = content.trimStart().slice(0, 200).toLowerCase();
  return (
    head.startsWith("{") ||
    head.startsWith("<rss") ||
    head.startsWith("<feed") ||
    head.startsWith("<?xml")
  );
}

/** Parses a feed, resolving relative item links against the feed URL. */
export function parseFeed(
  content: string,
  options: { readonly url: string; readonly contentType?: string | null },
): ParsedFeed {
  const trimmed = content.trimStart();
  const isJson = trimmed.startsWith("{") || (options.contentType ?? "").includes("json");

  let feed: ParsedFeed;
  if (isJson) {
    feed = parseJsonFeed(content);
  } else {
    const root = parseXml(content);
    if (root.name === "rss" || root.name.endsWith(":rss")) feed = parseRss(root);
    else if (root.name === "feed" || root.name.endsWith(":feed")) feed = parseAtom(root);
    else throw new XmlParseError(`Unsupported feed root element: ${root.name}.`);
  }

  return {
    ...feed,
    items: feed.items.map((item) => ({
      ...item,
      link: item.link ? resolveUrl(options.url, item.link) : null,
    })),
  };
}

/** Sitemap `<loc>` entries, used only to find listing pages to inspect. */
export function parseSitemap(content: string): string[] {
  const root = parseXml(content);
  if (root.name !== "urlset" && root.name !== "sitemapindex") {
    throw new XmlParseError(`Unsupported sitemap root element: ${root.name}.`);
  }
  return childNodes(root, "url")
    .map((url) => childText(url, "loc"))
    .filter((loc) => loc.length > 0);
}
