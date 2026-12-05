import type { PublisherContent } from "./content";
import type { PublisherPageType, PublisherRule } from "./types";

/**
 * Decides what kind of page was retrieved, before a candidate is created.
 *
 * A news article may report on a programme, an awards page may list prizes and
 * a conference page may quote a funding figure; none of them is the programme
 * itself, so none may become an opportunity. Classification uses structure
 * (body classes, an article date block) before wording, and wording before the
 * URL, so a page that merely lives under a programme-looking path is still
 * refused when its own markup says "article".
 */

export interface PageClassification {
  readonly type: PublisherPageType;
  /** Each signal that fired, with the text or class it matched. */
  readonly reasons: readonly string[];
}

function testAll(patterns: readonly RegExp[], value: string): string | null {
  for (const pattern of patterns) {
    const match = pattern.exec(value);
    if (match) return match[0];
  }
  return null;
}

export function classifyPageType(
  rule: PublisherRule,
  content: PublisherContent,
): PageClassification {
  const reasons: string[] = [];
  const classes = content.bodyClasses.join(" ");
  const title = content.title ?? "";
  const head = `${title}\n${content.text.slice(0, 600)}`;

  const portal = testAll(rule.applicationPortalPatterns, content.url);
  if (portal) return { type: "application_portal", reasons: [`url:${portal}`] };

  const hub = testAll(rule.hubUrlPatterns ?? [], content.url);
  if (hub) return { type: "listing", reasons: [`url_hub:${hub}`] };

  const excluded = testAll(rule.excludedUrlPatterns, content.url);
  if (excluded) {
    reasons.push(`url_excluded:${excluded}`);
    const news = testAll(rule.pageTypeSignals.news, `${classes}\n${head}`);
    if (news) return { type: "news", reasons: [...reasons, `signal:${news}`] };
    const event = testAll(rule.pageTypeSignals.event, `${classes}\n${head}`);
    if (event) return { type: "event", reasons: [...reasons, `signal:${event}`] };
    const report = testAll(rule.pageTypeSignals.report, `${classes}\n${head}`);
    if (report) return { type: "report", reasons: [...reasons, `signal:${report}`] };
    return { type: "corporate", reasons };
  }

  const news = testAll(rule.pageTypeSignals.news, `${classes}\n${head}`);
  if (news) return { type: "news", reasons: [`signal:${news}`] };

  const event = testAll(rule.pageTypeSignals.event, `${classes}\n${head}`);
  if (event) return { type: "event", reasons: [`signal:${event}`] };

  const report = testAll(rule.pageTypeSignals.report, `${classes}\n${head}`);
  if (report) return { type: "report", reasons: [`signal:${report}`] };

  const corporate = testAll(rule.pageTypeSignals.corporate, `${classes}\n${head}`);
  if (corporate) return { type: "corporate", reasons: [`signal:${corporate}`] };

  if (testAll(rule.opportunityUrlPatterns, content.url)) {
    return { type: "programme", reasons: ["url_matches_opportunity_pattern"] };
  }

  return { type: "unknown", reasons: ["no_signal_matched"] };
}

/** Page types that may never become an opportunity. */
export const REFUSED_PAGE_TYPES: readonly PublisherPageType[] = [
  "news",
  "event",
  "report",
  "corporate",
  "application_portal",
  "listing",
  "unknown",
];

export function isRefusedPageType(type: PublisherPageType): boolean {
  return REFUSED_PAGE_TYPES.includes(type);
}
