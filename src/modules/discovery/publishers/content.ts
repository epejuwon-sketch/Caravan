import { parseHtml, type HtmlDocument, type HtmlLink } from "../parsers/html";
import type { PublisherRule } from "./types";

/**
 * Reads the part of a page that carries the programme.
 *
 * A whole-page text dump mixes the programme with navigation, cookie banners
 * and the footer, which is how page chrome becomes a "description". The
 * extractor isolates the region a rule names, removes the elements the rule
 * excludes, and parses only what is left. It is a text operation on markup: no
 * script runs and no remote resource is fetched.
 */

export interface PublisherContent {
  readonly url: string;
  readonly title: string | null;
  readonly text: string;
  readonly headings: readonly string[];
  readonly links: readonly HtmlLink[];
  readonly siteName: string | null;
  readonly publishedAt: string | null;
  /** `<body>` class tokens; structural evidence for page-type classification. */
  readonly bodyClasses: readonly string[];
  /** Characters of body text in the region, after exclusion. */
  readonly length: number;
  /** True when no region matched and the whole document was used. */
  readonly usedWholeDocument: boolean;
  /** HTML of the region, kept so a rule can read headings the parser drops. */
  readonly regionHtml: string;
}

const VOID_ELEMENTS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

function bodyClasses(html: string): string[] {
  const match = /<body\b([^>]*)>/i.exec(html);
  if (!match) return [];
  const classAttribute = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(match[1] ?? "");
  const value = classAttribute?.[1] ?? classAttribute?.[2] ?? "";
  return value.split(/\s+/).filter(Boolean);
}

interface Region {
  readonly html: string;
  readonly start: number;
  readonly end: number;
  readonly tag: string;
}

/**
 * Returns the outermost region whose open tag matches one of `patterns`.
 *
 * Nesting of the same tag name is counted, so `<div><div></div></div>` yields
 * the outer element rather than stopping at the first close tag.
 */
export function findRegion(html: string, patterns: readonly RegExp[]): Region | null {
  for (const pattern of patterns) {
    const open = new RegExp(pattern.source, pattern.flags.replace("g", "")).exec(html);
    if (!open) continue;
    const tag = /^<([a-z0-9]+)/i.exec(open[0])?.[1]?.toLowerCase();
    if (!tag) continue;
    if (VOID_ELEMENTS.has(tag)) {
      return { html: open[0], start: open.index, end: open.index + open[0].length, tag };
    }
    const openTag = new RegExp(`<${tag}\\b`, "gi");
    const closeTag = new RegExp(`</${tag}\\s*>`, "gi");
    let depth = 0;
    let cursor = open.index;
    while (cursor < html.length) {
      openTag.lastIndex = cursor;
      closeTag.lastIndex = cursor;
      const nextOpen = openTag.exec(html);
      const nextClose = closeTag.exec(html);
      if (!nextClose) return null;
      if (nextOpen && nextOpen.index < nextClose.index) {
        depth += 1;
        cursor = nextOpen.index + nextOpen[0].length;
        continue;
      }
      depth -= 1;
      cursor = nextClose.index + nextClose[0].length;
      if (depth === 0) {
        return {
          html: html.slice(open.index, cursor),
          start: open.index,
          end: cursor,
          tag,
        };
      }
    }
    return null;
  }
  return null;
}

/** Removes an element and its contents, counting same-name nesting. */
function removeElement(html: string, openPattern: RegExp, tag: string): string {
  let output = "";
  let cursor = 0;
  const openTag = new RegExp(
    openPattern.source,
    openPattern.flags.includes("g") ? openPattern.flags : `${openPattern.flags}g`,
  );
  while (cursor < html.length) {
    openTag.lastIndex = cursor;
    const match = openTag.exec(html);
    if (!match) break;
    output += html.slice(cursor, match.index);
    if (VOID_ELEMENTS.has(tag)) {
      cursor = match.index + match[0].length;
      continue;
    }
    const openCount = new RegExp(`<${tag}\\b`, "gi");
    const closeCount = new RegExp(`</${tag}\\s*>`, "gi");
    let depth = 0;
    let scan = match.index;
    let end = -1;
    while (scan < html.length) {
      openCount.lastIndex = scan;
      closeCount.lastIndex = scan;
      const nextOpen = openCount.exec(html);
      const nextClose = closeCount.exec(html);
      if (!nextClose) break;
      if (nextOpen && nextOpen.index < nextClose.index) {
        depth += 1;
        scan = nextOpen.index + nextOpen[0].length;
        continue;
      }
      depth -= 1;
      scan = nextClose.index + nextClose[0].length;
      if (depth === 0) {
        end = scan;
        break;
      }
    }
    cursor = end === -1 ? match.index + match[0].length : end;
  }
  return output + html.slice(cursor);
}

function tagNameOf(pattern: RegExp): string | null {
  return /^<([a-z0-9]+)/i.exec(pattern.source)?.[1]?.toLowerCase() ?? null;
}

/** Nearest `<h1>` before `offset`, so a heading outside the region is kept. */
function leadingHeading(html: string, offset: number): string | null {
  const before = html.slice(0, offset);
  const matches = [...before.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/gi)];
  const last = matches.at(-1);
  if (!last) return null;
  const text =
    last[1]
      ?.replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim() ?? "";
  return text.length > 0 ? text : null;
}

export function extractPublisherContent(
  html: string,
  url: string,
  rule: PublisherRule,
): PublisherContent {
  const classes = bodyClasses(html);
  const region = findRegion(html, rule.content.regions);
  let regionHtml = region?.html ?? html;

  if (region) {
    for (const pattern of rule.content.exclude) {
      const tag = tagNameOf(pattern);
      if (!tag) continue;
      regionHtml = removeElement(regionHtml, pattern, tag);
    }
  }

  if (region && rule.content.includeLeadingHeading) {
    const heading = leadingHeading(html, region.start);
    if (heading && !regionHtml.includes(heading)) {
      regionHtml = `<h1>${heading}</h1>\n${regionHtml}`;
    }
  }

  const parsed: HtmlDocument = parseHtml(regionHtml, url);
  const title = parsed.primaryHeading ?? parsed.title;
  const siteName = parsed.meta["og:site_name"] ?? null;

  return {
    url,
    title,
    text: parsed.text,
    headings: parsed.headings,
    links: parsed.links,
    siteName,
    publishedAt: parsed.meta["article:published_time"] ?? parsed.timeValues[0] ?? null,
    bodyClasses: classes,
    length: parsed.text.length,
    usedWholeDocument: region === null,
    regionHtml,
  };
}
