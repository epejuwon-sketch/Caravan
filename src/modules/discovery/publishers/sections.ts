import { parseHtml } from "../parsers/html";
import type { PublisherContent } from "./content";
import type { PublisherRule, PublisherSectionRule } from "./types";

/**
 * Splits one publisher page into the distinct calls it carries.
 *
 * Some funders publish several calls on a single page — two expressions of
 * interest under one fund, for example. Treating that page as one opportunity
 * states an eligibility, an amount and a deadline that belong to different
 * calls, which is a factual error, not a formatting one.
 *
 * A split happens only where the rule names the publisher's own marker for a
 * distinct call ("REOI", "Call for Proposals"). Nothing is split on a generic
 * `<h2>`, because a programme's own workstreams use headings too and splitting
 * those would turn one programme into several records.
 */

export interface PublisherSection {
  /** Stable identity of the call within the page. */
  readonly key: string;
  /** The publisher's heading for the call, verbatim. */
  readonly label: string;
  /** Region HTML of the section, including the page preamble when configured. */
  readonly html: string;
  /** Parsed content of the section, shaped like a whole-page extraction. */
  readonly content: PublisherContent;
}

const HEADING = /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi;

function stripTags(value: string): string {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

interface HeadingHit {
  readonly start: number;
  readonly end: number;
  readonly level: number;
  readonly label: string;
}

interface Boundary {
  readonly start: number;
  readonly level: number;
}

function allHeadings(html: string): Boundary[] {
  const boundaries: Boundary[] = [];
  for (const match of html.matchAll(HEADING)) {
    boundaries.push({ start: match.index ?? 0, level: Number(match[1]) });
  }
  return boundaries;
}

function headingHits(html: string, rule: PublisherSectionRule): HeadingHit[] {
  const hits: HeadingHit[] = [];
  for (const match of html.matchAll(HEADING)) {
    const level = Number(match[1]);
    if (level < rule.headingLevels[0] || level > rule.headingLevels[1]) continue;
    const label = stripTags(match[2] ?? "");
    if (label.length === 0 || !rule.headingPattern.test(label)) continue;
    hits.push({
      start: match.index ?? 0,
      end: (match.index ?? 0) + match[0].length,
      level,
      label,
    });
  }
  return hits;
}

function buildSectionContent(
  parent: PublisherContent,
  html: string,
  label: string,
): PublisherContent {
  const parsed = parseHtml(html, parent.url);
  // The page title names the fund; the heading names the call. Both belong in
  // the record's title so a reader can tell two calls apart at a glance.
  const title =
    parent.title && !parent.title.toLowerCase().includes(label.toLowerCase())
      ? `${parent.title} — ${label}`
      : label;
  return {
    url: parent.url,
    title,
    text: parsed.text,
    headings: parsed.headings,
    links: parsed.links,
    siteName: parent.siteName,
    publishedAt: parent.publishedAt,
    bodyClasses: parent.bodyClasses,
    length: parsed.text.length,
    usedWholeDocument: false,
    regionHtml: html,
  };
}

/**
 * Returns the page's distinct calls, or an empty array when the page is one
 * record. A section shorter than the rule's floor is dropped rather than
 * guessed at: an unreadable section is quarantined, not extracted.
 */
export function extractSections(
  rule: PublisherRule,
  content: PublisherContent,
): readonly PublisherSection[] {
  const config = rule.sections;
  if (!config) return [];

  const hits = headingHits(content.regionHtml, config);
  if (hits.length < config.minSections) return [];

  const preamble =
    config.includePreamble && hits[0] ? content.regionHtml.slice(0, hits[0].start) : "";
  // A section ends at the next heading of the same or a higher rank, so a
  // trailing "Enquiries" block is not read as part of the last call.
  const boundaries = allHeadings(content.regionHtml);

  const sections: PublisherSection[] = [];
  const seen = new Set<string>();
  for (const [index, hit] of hits.entries()) {
    const next = boundaries.find(
      (boundary) => boundary.start > hit.start && boundary.level <= hit.level,
    );
    const body = content.regionHtml.slice(
      hit.start,
      next?.start ?? content.regionHtml.length,
    );
    const html = `${preamble}${body}`;
    const section = buildSectionContent(content, html, hit.label);
    if (section.length < config.minLength) continue;

    const base = slugify(hit.label);
    let key = base.length > 0 ? base : `call-${index + 1}`;
    let suffix = 2;
    while (seen.has(key)) key = `${base}-${suffix++}`;
    seen.add(key);

    sections.push({ key, label: hit.label, html, content: section });
  }
  return sections;
}
