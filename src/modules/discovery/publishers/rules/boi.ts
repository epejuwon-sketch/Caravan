import type { PublisherRule } from "../types";

/**
 * Bank of Industry.
 *
 * The home page is a navigation hub: its "programme" links include awards,
 * conference reports and news. The rule therefore selects only the pages that
 * describe one programme, and refuses everything else before a candidate exists.
 *
 * `/who-we-serve/<segment>/` and `/products/` are not opportunity pages: the
 * first lists a segment's products as headings, the second is a paginated
 * archive of product posts with no per-post URL. Measured on 2026-12-05,
 * `/who-we-serve/msmes/` names fifteen products in its own `h2` headings and
 * states no amount, so treating it as one opportunity produced a draft titled
 * "MSMEs". Such pages are now `listing` and refused; splitting one page into
 * several candidates is not supported yet (roadmap P19.2a).
 *
 * Two measured facts shape the rule. `/sector/*` pages are shells: their
 * server-rendered body is the heading alone (6–15 characters), so they cannot
 * become a draft and are excluded rather than retried. News posts are
 * `single-post` in the body class with a publication date; a news article may
 * report a facility but is not the programme, so it is refused as `news`.
 *
 * Application portals (`onlineportal.boi.ng`, `rapid.boi.ng`) are linked, never
 * fetched.
 */
export const boiRule: PublisherRule = {
  id: "boi",
  version: "1.2.0",
  publisher: "Bank of Industry",
  sourceSlugs: ["bank-of-industry"],
  domains: ["boi.ng"],

  opportunityUrlPatterns: [/^https:\/\/www\.boi\.ng\/sustainability\/[a-z0-9-]+\/?$/i],
  hubUrlPatterns: [
    /^https:\/\/www\.boi\.ng\/who-we-serve\/[a-z0-9-]+\/?$/i,
    /^https:\/\/www\.boi\.ng\/products(?:\/page\/\d+)?\/?$/i,
    /^https:\/\/www\.boi\.ng\/thematic-area\/[a-z0-9-]+\/?$/i,
  ],
  excludedUrlPatterns: [
    // Server-rendered body is the heading only.
    /^https:\/\/www\.boi\.ng\/sector\//i,
    /\/category\//i,
    /\/wp-content\//i,
    /\/feed\/?$/i,
    /\/tag\//i,
    /\/author\//i,
    /\/(?:about|awards-and-recognition|careers|privacy-policy|partners|management-team|our-organogram|our-locations|our-subsidiaries|impact|media|faqs|customer-support|policies|whistleblowing-portal|investor-relations-and-press-releases|annual-public-lecture|boi-sustainability-conference-2026|csr|corporate-strategy|search)\/?/i,
  ],
  applicationPortalPatterns: [/^https:\/\/(?:onlineportal|rapid)\.boi\.ng\//i],

  pageTypeSignals: {
    news: [/\bsingle-post\b/i, /\bNews & Events\b/i],
    event: [/boi-sustainability-conference/i, /\bconference\b[^.]{0,80}\bregister\b/i],
    report: [
      /\bannual report\b/i,
      /\bdownload report\b/i,
      /\bstate of esg adoption report\b/i,
    ],
    corporate: [/\bboard of directors\b/i, /\bcorporate strategy\b/i],
  },

  content: {
    regions: [/<main\b[^>]*\bid="content"/i],
    exclude: [
      /<nav\b/i,
      /<footer\b/i,
      /<header\b/i,
      /<form\b/i,
      /<aside\b/i,
      /<div\b[^>]*\b(?:cookie|elementor-location-popup|breadcrumb)\b/i,
    ],
    includeLeadingHeading: true,
    minLength: 200,
  },

  title: {
    strip: [/\s*-\s*Bank of Industry\s*$/i],
  },

  funding: {
    labelled: [/\bfunding (?:type|instrument)\b/i],
    ratePatterns: [/\b(\d+(?:\.\d+)?)\s*%\s*(?:interest|per annum|equity)/i],
  },

  dates: {
    historicalCycle: [
      /\b(?:19|20)\d{2}\s+(?:cycle|round|cohort)\b/i,
      /\bprevious (?:cycle|round|cohort)\b/i,
    ],
  },

  applicationLink: {
    text: [/\bapply\b/i, /\bvisit portal\b/i, /\bapply on myboi\b/i],
    hosts: ["onlineportal.boi.ng", "rapid.boi.ng", "boi.ng"],
  },

  // The Adaptation Fund page states two concurrent REOIs (EE1, EE2), each with
  // its own role, requirements and closing time. One record for the page would
  // attribute one call's eligibility to the other, so the page is split at the
  // publisher's own "Executing Entity N (EEN):" headings.
  sections: {
    headingPattern: /^Executing Entity \d+ \(EE\d+\)\s*:/i,
    headingLevels: [2, 4],
    minSections: 2,
    minLength: 150,
    includePreamble: false,
  },

  quality: {
    minDescriptionLength: 200,
    minScore: 0.75,
  },

  notes:
    "One programme per page, except where the publisher states several concurrent calls: those are split at the Executing Entity headings. /sustainability/<fund>/ pages are candidates; /who-we-serve/, /products/ and /thematic-area/ hubs, /sector/ shells, news, events and corporate pages are refused. Application portals are linked, never fetched.",
};
