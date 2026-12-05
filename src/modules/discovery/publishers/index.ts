import { decodeEntities } from "../parsers/xml";
import type { FundingTier, SourceDocument } from "../extraction/extract";
import { extractPublisherContent, type PublisherContent } from "./content";
import { classifyPageType, type PageClassification } from "./page-type";
import type { PublisherRule } from "./types";
import { boiRule } from "./rules/boi";
import { extractSections, type PublisherSection } from "./sections";
import { lsetfRule } from "./rules/lsetf";

/**
 * Registry of publisher rules.
 *
 * A rule is looked up by the discovery source it governs, so a source that has
 * no rule keeps the generic pipeline. Rules are plain data and are asserted
 * static (no global regex flags) so a lookup cannot mutate state between pages.
 */
export const PUBLISHER_RULES: readonly PublisherRule[] = [lsetfRule, boiRule];

export function publisherRuleForSource(slug: string): PublisherRule | null {
  return PUBLISHER_RULES.find((rule) => rule.sourceSlugs.includes(slug)) ?? null;
}

export function publisherRuleById(id: string): PublisherRule | null {
  return PUBLISHER_RULES.find((rule) => rule.id === id) ?? null;
}

export function publisherRuleForUrl(url: string): PublisherRule | null {
  for (const rule of PUBLISHER_RULES) {
    let host: string;
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      continue;
    }
    const onDomain = rule.domains.some(
      (domain) => host === domain || host.endsWith(`.${domain}`),
    );
    if (onDomain) return rule;
  }
  return null;
}

export interface PublisherPage {
  readonly rule: PublisherRule;
  readonly content: PublisherContent;
  readonly pageType: PageClassification;
  readonly document: SourceDocument;
  readonly tiers: readonly FundingTier[];
  readonly rates: readonly PublisherRate[];
  /** Distinct calls on this page; empty when the page is one record. */
  readonly sections: readonly PublisherSection[];
}

export interface PublisherRate {
  readonly kind: "interest_rate" | "equity_contribution";
  readonly percent: number;
  readonly wording: string;
}

function stripMarkup(value: string): string {
  return decodeEntities(value.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

/** True when the URL may become a candidate under this rule. */
export function matchesOpportunityUrl(rule: PublisherRule, url: string): boolean {
  if (rule.excludedUrlPatterns.some((pattern) => pattern.test(url))) return false;
  if (rule.applicationPortalPatterns.some((pattern) => pattern.test(url))) return false;
  return rule.opportunityUrlPatterns.some((pattern) => pattern.test(url));
}

/**
 * Reads the named tiers a publisher lists, each with its own range.
 *
 * A tier is only recorded when its heading states both a label and a range in
 * the publisher's own currency wording; the tier is never inferred from the
 * order of two figures on the page.
 */
export function extractTiers(
  rule: PublisherRule,
  content: PublisherContent,
): readonly FundingTier[] {
  if (!rule.tiers) return [];
  const pattern = rule.tiers.headingPattern;
  const headings = [
    ...content.regionHtml.matchAll(/<h[2-4]\b[^>]*>([\s\S]*?)<\/h[2-4]\s*>/gi),
  ];
  const tiers: FundingTier[] = [];
  const seen = new Set<string>();
  for (const heading of headings) {
    const text = stripMarkup(heading[1] ?? "");
    const match = pattern.exec(text);
    if (!match?.groups) continue;
    const min = Number((match.groups.min ?? "").replace(/,/g, ""));
    const max = Number((match.groups.max ?? "").replace(/,/g, ""));
    if (!Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || max < min) continue;
    const label = (match.groups.label ?? "").trim();
    const key = `${label}:${min}:${max}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const per = (match.groups.per ?? "").trim();
    const perUnit = per.length > 0 ? per.toLowerCase() : null;
    tiers.push({
      label,
      minMinor: min * 100,
      maxMinor: max * 100,
      currencyCode: "NGN",
      perUnit,
      wording: text,
    });
  }
  return tiers;
}

/** Rates the publisher states (interest, equity contribution), never an award. */
export function extractRates(
  rule: PublisherRule,
  text: string,
): readonly PublisherRate[] {
  const rates: PublisherRate[] = [];
  const seen = new Set<string>();
  for (const pattern of rule.funding.ratePatterns) {
    const global = new RegExp(pattern.source, `${pattern.flags.replace("g", "")}g`);
    for (const match of text.matchAll(global)) {
      const percent = Number(match[1]);
      if (!Number.isFinite(percent)) continue;
      const wording = match[0];
      // "5% of loan size" is an equity contribution only when the label says
      // so; the label sits before the figure, so the context is read with it.
      const start = Math.max(0, (match.index ?? 0) - 40);
      const context = text.slice(start, (match.index ?? 0) + wording.length);
      const kind = /equity/i.test(context) ? "equity_contribution" : "interest_rate";
      const key = `${kind}:${percent}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rates.push({ kind, percent, wording });
    }
  }
  return rates;
}

export function evaluatePublisherPage(input: {
  readonly rule: PublisherRule;
  readonly html: string;
  readonly url: string;
}): PublisherPage {
  const content = extractPublisherContent(input.html, input.url, input.rule);
  const pageType = classifyPageType(input.rule, content);
  const tiers = extractTiers(input.rule, content);
  const rates = extractRates(input.rule, content.text);
  const document: SourceDocument = {
    url: input.url,
    title: content.title,
    summary: null,
    text: content.text,
    siteName: content.siteName,
    publishedAt: content.publishedAt,
    updatedAt: null,
    links: content.links,
  };
  const sections = extractSections(input.rule, content);
  return { rule: input.rule, content, pageType, document, tiers, rates, sections };
}
