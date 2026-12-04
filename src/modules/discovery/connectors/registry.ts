import { z } from "zod";

/**
 * Connector registry.
 *
 * A connector describes how a source may be read, what it is allowed to do and
 * what evidence it produces. The discovery engine looks a connector up here
 * instead of branching on a string, so adding a source format is a new entry,
 * not a change to the pipeline.
 *
 * A descriptor is a contract, not an implementation: `planned` entries have no
 * fetcher and are refused by the engine. Nothing here performs network I/O, so
 * importing the registry in a test never reaches the internet.
 */

const httpsUrl = z
  .string()
  .trim()
  .regex(/^https:\/\/[^\s]+$/, "Use a full https URL.");

export type ConnectorKind = "feed" | "html" | "structured" | "manual" | "partner_api";

export interface ConnectorAccessPolicy {
  /** A robots.txt check is required before the first fetch of a host. */
  readonly robotsRequired: boolean;
  /** A person must record a terms-of-use review before activation. */
  readonly termsReviewRequired: boolean;
  /** Ceiling the engine applies per host, independent of the source setting. */
  readonly maxRequestsPerMinute: number;
  /** Attribution text must be shown wherever the record is displayed. */
  readonly attributionRequired: boolean;
}

export interface ConnectorCapabilities {
  readonly retrieval: boolean;
  readonly parsing: boolean;
  readonly normalization: boolean;
  readonly healthCheck: boolean;
}

export interface ConnectorDescriptor {
  readonly id: string;
  readonly displayName: string;
  readonly kind: ConnectorKind;
  readonly version: string;
  readonly status: "available" | "planned" | "retired";
  readonly description: string;
  /** Configuration this connector accepts, validated before a run starts. */
  readonly configSchema: z.ZodTypeAny;
  readonly accessPolicy: ConnectorAccessPolicy;
  readonly capabilities: ConnectorCapabilities;
}

const feedPolicy: ConnectorAccessPolicy = {
  robotsRequired: true,
  termsReviewRequired: true,
  maxRequestsPerMinute: 12,
  attributionRequired: true,
};

const available = (
  id: string,
  displayName: string,
  kind: ConnectorKind,
  description: string,
  configSchema: z.ZodTypeAny,
  maxRequestsPerMinute: number,
): ConnectorDescriptor => ({
  id,
  displayName,
  kind,
  version: "1.0.0",
  status: "available",
  description,
  configSchema,
  accessPolicy: { ...feedPolicy, maxRequestsPerMinute },
  capabilities: {
    retrieval: true,
    parsing: true,
    normalization: true,
    healthCheck: true,
  },
});

export const CONNECTORS: readonly ConnectorDescriptor[] = [
  available(
    "rss",
    "RSS feed",
    "feed",
    "Reads an RSS 2.0 feed published by the institution.",
    z.object({ feedUrl: httpsUrl.optional() }),
    12,
  ),
  available(
    "atom",
    "Atom feed",
    "feed",
    "Reads an Atom 1.0 feed published by the institution.",
    z.object({ feedUrl: httpsUrl.optional() }),
    12,
  ),
  available(
    "json_feed",
    "JSON Feed",
    "feed",
    "Reads a JSON Feed 1.x document published by the institution.",
    z.object({ feedUrl: httpsUrl.optional() }),
    12,
  ),
  available(
    "html",
    "HTML listing page",
    "html",
    "Reads a public listing page and follows programme-looking links on the same domain.",
    z.object({ listingPath: z.string().trim().max(500).optional() }),
    6,
  ),
  available(
    "xml",
    "XML sitemap",
    "structured",
    "Reads a bounded XML sitemap. No DTD, no external entities, no recursive crawl.",
    z.object({ sitemapUrl: httpsUrl.optional() }),
    6,
  ),
  available(
    "text",
    "Plain text page",
    "html",
    "Reads a single plain-text notice. Extracts only what the text states.",
    z.object({}),
    6,
  ),
  available(
    "curated_import",
    "Curated import file",
    "manual",
    "Imports a reviewed CSV or JSON file supplied by an operator. Creates drafts only.",
    z.object({ format: z.enum(["csv", "json"]) }),
    0,
  ),
  available(
    "manual_submission",
    "Manual submission",
    "manual",
    "A person records a programme they found, with the URL they read it on.",
    z.object({}),
    0,
  ),
  {
    id: "json_api",
    displayName: "Official JSON API",
    kind: "partner_api",
    version: "0.0.0",
    status: "planned",
    description:
      "Reads a documented partner API. Requires the partner's permission, a documented endpoint and fixtures from the real payload.",
    configSchema: z.object({ endpoint: httpsUrl, apiVersion: z.string().trim().max(20) }),
    accessPolicy: {
      robotsRequired: false,
      termsReviewRequired: true,
      maxRequestsPerMinute: 30,
      attributionRequired: true,
    },
    capabilities: {
      retrieval: false,
      parsing: false,
      normalization: true,
      healthCheck: false,
    },
  },
  {
    id: "partner_feed",
    displayName: "Partner feed",
    kind: "partner_api",
    version: "0.0.0",
    status: "planned",
    description:
      "A private feed agreed with a funder. Not implemented; no partner agreement exists.",
    configSchema: z.object({ feedUrl: httpsUrl }),
    accessPolicy: {
      robotsRequired: false,
      termsReviewRequired: true,
      maxRequestsPerMinute: 30,
      attributionRequired: true,
    },
    capabilities: {
      retrieval: false,
      parsing: false,
      normalization: true,
      healthCheck: false,
    },
  },
];

export function listConnectors(): readonly ConnectorDescriptor[] {
  return CONNECTORS;
}

export function findConnector(id: string): ConnectorDescriptor | null {
  return CONNECTORS.find((connector) => connector.id === id) ?? null;
}

export function connectorForRetrievalMethod(method: string): ConnectorDescriptor | null {
  return findConnector(method);
}

/** Configuration is validated before a run starts, never mid-fetch. */
export function validateConnectorConfig(
  id: string,
  config: unknown,
): { readonly ok: true } | { readonly ok: false; readonly issues: readonly string[] } {
  const connector = findConnector(id);
  if (!connector) return { ok: false, issues: [`Unknown connector ${id}.`] };
  if (connector.status !== "available") {
    return { ok: false, issues: [`Connector ${id} is ${connector.status}.`] };
  }
  const parsed = connector.configSchema.safeParse(config ?? {});
  if (parsed.success) return { ok: true };
  return {
    ok: false,
    issues: parsed.error.issues.map(
      (issue) => `${issue.path.join(".") || "config"}: ${issue.message}`,
    ),
  };
}
