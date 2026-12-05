import type { PublisherRule } from "../types";

/**
 * Lagos State Employment Trust Fund.
 *
 * Governance restricts this source to the public MSME programme page
 * (`/content/msme-loan-programme`), which lists the loan tiers and their
 * requirements. The page's own header, the programme sub-menu and the footer are
 * outside the article, so the article is the main region and the page's `<h1>`
 * is kept as the title. The application portal (`loans.lsetf.ng`) is linked, not
 * fetched: it is outside the source's allow-list and sits behind a login.
 *
 * The page states eight tiers, each with a range and a maximum, so a single
 * "award" would be false. Tiers are extracted as tiers.
 */
export const lsetfRule: PublisherRule = {
  id: "lsetf",
  version: "1.0.0",
  publisher: "Lagos State Employment Trust Fund",
  sourceSlugs: ["lagos-state-employment-trust-fund"],
  domains: ["lsetf.ng"],

  opportunityUrlPatterns: [/^https:\/\/lsetf\.ng\/content\/[a-z0-9-]+\/?$/i],
  excludedUrlPatterns: [
    /\/user\//i,
    /\/beneficiaries\/?$/i,
    /\/testimonials\/?$/i,
    /\/search\//i,
    /\/admin\//i,
    /\/node\/\d+\/edit/i,
  ],
  applicationPortalPatterns: [/^https:\/\/loans\.lsetf\.ng\//i],

  pageTypeSignals: {
    news: [/\bnode-type-(?:article|blog)\b/i, /\bposted on\b/i],
    event: [/\bnode-type-event\b/i],
    report: [/\bannual report\b/i, /\bdownload (?:the )?report\b/i],
    corporate: [/\bboard of directors\b/i, /\bour mandate\b/i],
  },

  content: {
    regions: [/<article\b/i],
    exclude: [
      /<nav\b/i,
      /<aside\b/i,
      /<form\b/i,
      /<footer\b/i,
      /<header\b/i,
      /<section\b[^>]*\bblock-menu\b/i,
      /<div\b[^>]*\b(?:cookie|breadcrumb|social-share|share-links)\b/i,
    ],
    includeLeadingHeading: true,
    minLength: 300,
  },

  title: {
    strip: [/\s*\|\s*LSETF\s*$/i, /\s*-\s*Lagos State Employment Trust Fund\s*$/i],
  },

  funding: {
    labelled: [/\b(?:loan|interest rate|equity)\b/i],
    ratePatterns: [
      /\b(\d+(?:\.\d+)?)\s*%\s*(?:interest|per annum|equity|of (?:the )?loan)/i,
    ],
  },

  dates: {
    historicalCycle: [
      /\b(?:19|20)\d{2}\s+(?:cycle|round|cohort)\b/i,
      /\bprevious (?:cycle|round|cohort)\b/i,
      /\bapplications? (?:are|is) closed\b/i,
    ],
  },

  applicationLink: {
    text: [/^apply\b/i, /\bapply here\b/i, /\bapply now\b/i],
    hosts: ["loans.lsetf.ng", "lsetf.ng"],
  },

  quality: {
    minDescriptionLength: 200,
    minScore: 0.75,
  },

  tiers: {
    headingPattern:
      /^(?<label>[^()]+?)\s*\(\s*(?:N|₦|=N=)\s*(?<min>[\d,]+)\s*(?:-|–|—|to)\s*(?:N|₦|=N=)?\s*(?<max>[\d,]+)\s*\)\s*(?<per>per\s+\w+)?\s*$/i,
    perUnitPattern: /\bper (person|business|beneficiary|enterprise)\b/i,
  },

  notes:
    "Public MSME programme page only. Application portal is linked, never fetched. Eight named loan tiers; no single award is recorded.",
};
