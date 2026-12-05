import type { ExtractedOpportunity } from "../extraction/extract";
import { isFound } from "../extraction/extract";
import { normaliseWhitespace } from "../normalisation/text";
import type { PublisherContent } from "./content";
import { isRefusedPageType, type PageClassification } from "./page-type";
import type { PublisherRule } from "./types";

/**
 * The quality gate a candidate must pass before a draft is created.
 *
 * A score is evidence for a reviewer, not permission to publish: passing the
 * gate only allows a DRAFT, and a human still reviews it. Each check records
 * why it passed or failed, so a rejection is explainable from the run record.
 */

export type CheckStatus = "pass" | "warn" | "fail";

export interface QualityCheck {
  readonly id: string;
  readonly status: CheckStatus;
  readonly detail: string;
}

export interface QualityAssessment {
  readonly passed: boolean;
  readonly score: number;
  readonly checks: readonly QualityCheck[];
  readonly rejectionReasons: readonly string[];
}

const NAV_LABELS = [
  "who we are",
  "what we offer",
  "our people",
  "management team",
  "investor relations",
  "privacy policy",
  "customer support",
  "contact us",
  "whistleblowing",
  "reportgov",
  "skip to content",
  "cookie",
  "search",
  "faqs",
  "careers",
  "newsletter",
  "subscribe",
];

const CHROME_OPENING =
  /^(skip to content|skip to main|cookies?\b|we use cookies|menu\b|search\b|home\b\s*[|»›])/i;

/** True when text reads as navigation or a banner rather than a programme. */
export function looksLikePageChrome(text: string): boolean {
  const value = normaliseWhitespace(text).toLowerCase();
  if (value.length === 0) return true;
  if (CHROME_OPENING.test(value)) return true;
  const head = value.slice(0, 400);
  const hits = NAV_LABELS.filter((label) => head.includes(label)).length;
  return hits >= 3;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function allowedApplicationHost(rule: PublisherRule, url: string): boolean {
  const host = hostOf(url);
  if (!host) return false;
  const allowed = [...rule.applicationLink.hosts, ...rule.domains];
  return allowed.some(
    (domain) =>
      host === domain.toLowerCase() || host.endsWith(`.${domain.toLowerCase()}`),
  );
}

export interface QualityInput {
  readonly rule: PublisherRule;
  readonly content: PublisherContent;
  readonly extraction: ExtractedOpportunity;
  readonly pageType: PageClassification;
  /** Today, so a deadline check is reproducible in a test. */
  readonly today?: string;
}

export function assessCandidate(input: QualityInput): QualityAssessment {
  const { rule, content, extraction, pageType } = input;
  const today = input.today ?? new Date().toISOString().slice(0, 10);
  const checks: QualityCheck[] = [];

  checks.push(
    isRefusedPageType(pageType.type)
      ? {
          id: "page_type",
          status: "fail",
          detail: `Page classified as ${pageType.type} (${pageType.reasons.join("; ")}).`,
        }
      : {
          id: "page_type",
          status: "pass",
          detail: `Page classified as ${pageType.type}.`,
        },
  );

  const title = isFound(extraction.title) ? extraction.title.value.trim() : "";
  checks.push(
    title.length < 3
      ? { id: "title", status: "fail", detail: "The page does not name a programme." }
      : looksLikePageChrome(title)
        ? { id: "title", status: "fail", detail: "The title is page chrome." }
        : { id: "title", status: "pass", detail: `Title: ${title.slice(0, 80)}` },
  );

  checks.push(
    content.length < rule.content.minLength
      ? {
          id: "content",
          status: "fail",
          detail: `Main content is ${content.length} characters; the rule needs ${rule.content.minLength}.`,
        }
      : {
          id: "content",
          status: "pass",
          detail: `Main content is ${content.length} characters.`,
        },
  );

  const description = isFound(extraction.description) ? extraction.description.value : "";
  if (description.length < rule.quality.minDescriptionLength) {
    checks.push({
      id: "description",
      status: "fail",
      detail: `Description is ${description.length} characters; the rule needs ${rule.quality.minDescriptionLength}.`,
    });
  } else if (looksLikePageChrome(description)) {
    checks.push({
      id: "description",
      status: "fail",
      detail: "The description reads as navigation or a cookie banner.",
    });
  } else {
    checks.push({
      id: "description",
      status: "pass",
      detail: `Description is ${description.length} characters.`,
    });
  }

  const funding = extraction.funding;
  if (isFound(funding.kind) && isFound(funding.currencyCode)) {
    checks.push({
      id: "funding_amount",
      status: "pass",
      detail: "An amount and its currency are stated.",
    });
  } else if (funding.statements.length > 0 && !isFound(funding.currencyCode)) {
    checks.push({
      id: "funding_amount",
      status: "warn",
      detail: "Figures are stated without a currency; the currency is unknown.",
    });
  } else if (funding.kind.status === "ambiguous") {
    checks.push({
      id: "funding_amount",
      status: "warn",
      detail: "Several figures are stated; a reviewer must choose the structure.",
    });
  } else {
    checks.push({
      id: "funding_amount",
      status: "warn",
      detail: "No award amount is stated.",
    });
  }

  if (isFound(extraction.deadline)) {
    const inPast = extraction.deadline.value < today;
    checks.push(
      inPast
        ? {
            id: "dates",
            status: "fail",
            detail: `Closing date ${extraction.deadline.value} is in the past.`,
          }
        : {
            id: "dates",
            status: "pass",
            detail: `Closing date ${extraction.deadline.value}.`,
          },
    );
  } else if (extraction.deadline.status === "ambiguous") {
    checks.push({
      id: "dates",
      status: "warn",
      detail: "A date is stated but cannot be read as a deadline.",
    });
  } else {
    checks.push({
      id: "dates",
      status: "pass",
      detail: "No closing date is stated; none was invented.",
    });
  }

  if (isFound(extraction.applicationUrl)) {
    checks.push(
      allowedApplicationHost(rule, extraction.applicationUrl.value)
        ? {
            id: "application_link",
            status: "pass",
            detail: `Application route on ${hostOf(extraction.applicationUrl.value)}.`,
          }
        : {
            id: "application_link",
            status: "warn",
            detail: `Application link ${extraction.applicationUrl.value} is outside the rule's hosts.`,
          },
    );
  } else {
    checks.push({
      id: "application_link",
      status: "warn",
      detail: "No application route is stated.",
    });
  }

  checks.push(
    isFound(extraction.applicantTypes) || isFound(extraction.countries)
      ? { id: "eligibility", status: "pass", detail: "Eligibility wording is present." }
      : {
          id: "eligibility",
          status: "warn",
          detail: "The page does not state who may apply.",
        },
  );

  const excerpt = normaliseWhitespace(extraction.excerpt);
  const body = normaliseWhitespace(content.text);
  checks.push(
    excerpt.length > 0 && body.includes(excerpt.slice(0, 80))
      ? {
          id: "provenance",
          status: "pass",
          detail: "The evidence excerpt appears in the page.",
        }
      : {
          id: "provenance",
          status: "fail",
          detail: "The evidence excerpt does not appear in the retrieved page.",
        },
  );

  const weighted = checks.filter((check) => check.id !== "page_type");
  const score =
    weighted.reduce(
      (sum, check) =>
        sum + (check.status === "pass" ? 1 : check.status === "warn" ? 0.5 : 0),
      0,
    ) / Math.max(weighted.length, 1);
  const rejectionReasons = checks
    .filter((check) => check.status === "fail")
    .map((check) => check.id);

  return {
    passed: rejectionReasons.length === 0 && score >= rule.quality.minScore,
    score: Math.round(score * 100) / 100,
    checks,
    rejectionReasons,
  };
}
