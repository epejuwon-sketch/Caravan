/**
 * A publisher rule describes one publisher's pages well enough that extraction
 * can be deterministic: which links are opportunities, which region of the page
 * carries the programme, which page types must be refused, and how much content
 * a page must state before a draft may be created from it.
 *
 * A rule may narrow what the global pipeline accepts; it may never widen it.
 * The source allow-list, the SSRF checks and the governance review still decide
 * whether a URL may be fetched at all.
 *
 * Rules are versioned. Bump `version` whenever a pattern or threshold changes,
 * so an extraction can be traced to the rule that produced it.
 */

export type PublisherPageType =
  | "programme"
  | "news"
  | "event"
  | "report"
  | "corporate"
  | "application_portal"
  | "listing"
  | "unknown";

export interface PublisherSectionRule {
  /** The publisher's wording that starts a distinct call. */
  readonly headingPattern: RegExp;
  /** Heading levels the marker may appear at. */
  readonly headingLevels: readonly [number, number];
  /** Fewer matching headings than this means the page is one record. */
  readonly minSections: number;
  /** Body text a section must state to stand on its own. */
  readonly minLength: number;
  /** Repeat the page preamble (funder, fund) in each section's text. */
  readonly includePreamble: boolean;
}

export interface PublisherRule {
  readonly id: string;
  /** Semantic version of this rule. Stored with every extraction it governs. */
  readonly version: string;
  readonly publisher: string;
  /** Discovery source slugs this rule governs. */
  readonly sourceSlugs: readonly string[];
  readonly domains: readonly string[];

  /** A URL matching one of these may become a candidate. */
  readonly opportunityUrlPatterns: readonly RegExp[];
  /** A URL matching one of these may never become a candidate, whatever else matches. */
  readonly excludedUrlPatterns: readonly RegExp[];
  /**
   * Category hubs and paginated archives: a page that lists several programmes.
   * Classified `listing` and refused, because one page is not one opportunity.
   */
  readonly hubUrlPatterns?: readonly RegExp[];
  /** Paths that are an application portal, never a programme page. */
  readonly applicationPortalPatterns: readonly RegExp[];

  readonly pageTypeSignals: {
    /** Structural markers of an article: body classes, a publication date block. */
    readonly news: readonly RegExp[];
    readonly event: readonly RegExp[];
    readonly report: readonly RegExp[];
    readonly corporate: readonly RegExp[];
  };

  readonly content: {
    /** Open-tag patterns; the first match becomes the main region. */
    readonly regions: readonly RegExp[];
    /** Element open tags to remove from the region (navigation, banners, forms). */
    readonly exclude: readonly RegExp[];
    /** Prepend the nearest preceding `<h1>` when the heading sits outside the region. */
    readonly includeLeadingHeading: boolean;
    /** Below this many characters of body text the page is not usable. */
    readonly minLength: number;
  };

  readonly title: {
    /** Applied to the extracted title, in order. */
    readonly strip: readonly RegExp[];
  };

  readonly funding: {
    /** Extra publisher wording that states the instrument explicitly. */
    readonly labelled: readonly RegExp[];
    /** Figures that are a rate or a ratio, never an award. */
    readonly ratePatterns: readonly RegExp[];
  };

  readonly dates: {
    /** Wording that marks a past or superseded funding cycle. */
    readonly historicalCycle: readonly RegExp[];
  };

  readonly applicationLink: {
    /** Link text that marks an application route. */
    readonly text: readonly RegExp[];
    /** Hosts an application route may sit on. The route is linked, never fetched. */
    readonly hosts: readonly string[];
  };

  readonly quality: {
    /** A description shorter than this is not enough to publish. */
    readonly minDescriptionLength: number;
    /** Minimum weighted score for a candidate to become a draft. */
    readonly minScore: number;
  };

  /**
   * Distinct calls published on one page. Present only where the publisher
   * uses its own marker for a separate call; a page without that marker is one
   * record, whatever headings it carries.
   */
  readonly sections?: PublisherSectionRule;

  /** Multi-tier amount extraction, when the publisher lists named tiers. */
  readonly tiers?: {
    /** Heading text that carries a tier and its range. */
    readonly headingPattern: RegExp;
    /** Text after the range that names who the figure applies to. */
    readonly perUnitPattern: RegExp;
  };

  /** Why the rule exists and what it deliberately refuses. */
  readonly notes: string;
}
