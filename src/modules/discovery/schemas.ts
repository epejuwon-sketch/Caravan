import { z } from "zod";

import type { ExtractedOpportunity } from "./extraction/extract";

import { sourceReliability } from "@/modules/database/schema";

import {
  discoveryRetrievalMethod,
  discoveryRunTrigger,
  discoverySourceCategory,
  discoveryStrategy,
} from "@/modules/database/schema";

/**
 * Input contracts for discovery. They mirror the database checks so a caller
 * gets a specific message, and they reject a source that could never be
 * fetched safely: plain HTTP, an IP literal, a path with credentials or an
 * empty domain allow-list.
 */

const httpsUrl = z
  .string()
  .trim()
  .min(10)
  .max(2048)
  .regex(/^https:\/\/[^\s]+$/, "Use a full https URL.");

const domain = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(253)
  .regex(
    /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/,
    "Use a registrable domain such as example.org.",
  );

export const discoverySourceInputSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(2)
    .max(120)
    .regex(/^[a-z0-9][a-z0-9-]*$/, "Use lowercase letters, digits and hyphens."),
  name: z.string().trim().min(2).max(200),
  category: z.enum(discoverySourceCategory),
  baseUrl: httpsUrl,
  countryCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/)
    .nullable()
    .optional(),
  languages: z.array(z.string().trim().min(2).max(10)).min(1).max(5).default(["en"]),
  retrievalMethod: z.enum(discoveryRetrievalMethod),
  strategy: z.enum(discoveryStrategy),
  allowedDomains: z.array(domain).min(1).max(20),
  pollingIntervalMinutes: z.number().int().min(15).max(10080).default(1440),
  reliability: z.enum(sourceReliability.enumValues).default("unknown"),
  description: z.string().trim().min(10).max(2000).nullable().optional(),
  publisher: z.string().trim().min(2).max(200).nullable().optional(),
  /** The publisher's own opportunity listing, when it has one. */
  opportunitiesUrl: httpsUrl.nullable().optional(),
  contactUrl: httpsUrl.nullable().optional(),
  jurisdictions: z.array(z.string().trim().min(2).max(60)).max(20).optional(),
  config: z.record(z.string(), z.unknown()).default({}),
});
export type DiscoverySourceInput = z.infer<typeof discoverySourceInputSchema>;

export const discoveryRunOptionsSchema = z.object({
  trigger: z.enum(discoveryRunTrigger).default("manual"),
  requestId: z.string().trim().max(64).nullable().optional(),
  /** A dry run retrieves and extracts but writes no candidates or drafts. */
  dryRun: z.boolean().default(false),
});
export type DiscoveryRunOptions = z.infer<typeof discoveryRunOptionsSchema>;

export const fieldStatusSchema = z.enum(["found", "not_stated", "ambiguous", "invalid"]);

function fieldOf<T extends z.ZodTypeAny>(inner: T) {
  return z.object({
    value: inner.nullable(),
    status: fieldStatusSchema,
    raw: z.string().nullable(),
    note: z.string().optional(),
  });
}

export const extractedOpportunitySchema = z.object({
  title: fieldOf(z.string().max(300)),
  providerName: fieldOf(z.string().max(200)),
  description: fieldOf(z.string().max(5000)),
  opportunityType: fieldOf(z.string().max(40)),
  deadline: fieldOf(z.string().max(40)),
  deadlineTimezone: fieldOf(z.string().max(64)),
  opensAt: fieldOf(z.string().max(40)),
  funding: z.object({
    kind: fieldOf(z.enum(["fixed", "min", "max", "range"])),
    currencyCode: fieldOf(z.string().length(3)),
    minMinor: fieldOf(z.number().int().nonnegative()),
    maxMinor: fieldOf(z.number().int().nonnegative()),
    fixedMinor: fieldOf(z.number().int().nonnegative()),
    tiers: z
      .array(
        z.object({
          label: z.string().max(200),
          minMinor: z.number().int().nonnegative(),
          maxMinor: z.number().int().nonnegative(),
          currencyCode: z.string().length(3),
          perUnit: z.string().max(40).nullable(),
          wording: z.string().max(300),
        }),
      )
      .max(20)
      .default([]),
    rates: z
      .array(
        z.object({
          kind: z.enum(["interest_rate", "equity_contribution"]),
          percent: z.number().nonnegative(),
          wording: z.string().max(160),
        }),
      )
      .max(10)
      .default([]),
    instrument: z
      .object({
        instrument: z.string().max(40),
        basis: z.enum(["labelled", "instrument", "category", "none"]),
        confidence: z.number().min(0).max(1),
        evidence: z.string().max(400).nullable(),
        components: z
          .array(
            z.object({
              instrument: z.string().max(40),
              basis: z.enum(["labelled", "instrument", "category", "none"]),
              evidence: z.string().max(400),
            }),
          )
          .max(10),
        ambiguous: z.boolean(),
      })
      .optional(),
  }),
  countries: fieldOf(z.array(z.string().length(2)).max(20)),
  applicantTypes: fieldOf(z.array(z.string().max(40)).max(20)),
  categories: fieldOf(z.array(z.string().max(48)).max(20)),
  applicationUrl: fieldOf(z.string().max(2048)),
  applicationInstructions: fieldOf(z.string().max(1000)),
  rollingDeadline: fieldOf(z.boolean()),
  sourcePublishedAt: fieldOf(z.string().max(40)),
  sourceUpdatedAt: fieldOf(z.string().max(40)),
  warnings: z.array(z.string().max(80)).max(20),
  suspiciousInstruction: z.boolean(),
  excerpt: z.string().max(2000),
  quality: z
    .object({
      passed: z.boolean(),
      score: z.number().min(0).max(1),
      checks: z
        .array(
          z.object({
            id: z.string().max(40),
            status: z.enum(["pass", "warn", "fail"]),
            detail: z.string().max(300),
          }),
        )
        .max(20),
      rejectionReasons: z.array(z.string().max(40)).max(20),
      ruleId: z.string().max(40),
      ruleVersion: z.string().max(20),
    })
    .optional(),
});
export type ExtractedOpportunityInput = z.infer<typeof extractedOpportunitySchema>;

/** A discovered candidate before duplicate assessment. */
export const candidateDraftSchema = z.object({
  originalUrl: z
    .string()
    .trim()
    .max(2048)
    .regex(/^https?:\/\/[^\s]+$/),
  canonicalUrl: z
    .string()
    .trim()
    .max(2048)
    .regex(/^https?:\/\/[^\s]+$/),
  title: z.string().trim().max(300).nullable(),
  providerName: z.string().trim().max(200).nullable(),
  httpStatus: z.number().int().min(100).max(599).nullable(),
  contentSha256: z.string().regex(/^[0-9a-f]{64}$/),
  extractionMethod: z.enum([...discoveryRetrievalMethod, "curated_import"]),
  extractionStatus: z.enum(["extracted", "partial", "failed", "unsupported"]),
  evidenceExcerpt: z.string().max(2000).nullable(),
  /** Which call on the page, when the page states several. "" for one record. */
  sectionKey: z.string().trim().max(120).default(""),
  sectionLabel: z.string().trim().max(300).nullable().default(null),
  extracted: extractedOpportunitySchema,
});
/** A candidate's extraction, plus the publisher rule's quality assessment. */
export type ExtractedWithQuality = ExtractedOpportunity & {
  readonly quality?: {
    readonly passed: boolean;
    readonly score: number;
    readonly checks: readonly {
      readonly id: string;
      readonly status: "pass" | "warn" | "fail";
      readonly detail: string;
    }[];
    readonly rejectionReasons: readonly string[];
    readonly ruleId: string;
    readonly ruleVersion: string;
  };
};

export type CandidateDraft = Omit<
  z.infer<typeof candidateDraftSchema>,
  "extracted" | "sectionKey" | "sectionLabel"
> & {
  readonly sectionKey?: string;
  readonly sectionLabel?: string | null;
  readonly extracted: ExtractedWithQuality;
};

/**
 * One row of a curated import. Every row must name the official page it came
 * from: a curated file is a convenience, not a second source of truth.
 */
export const curatedRowSchema = z.object({
  title: z.string().trim().min(3).max(300),
  url: z
    .string()
    .trim()
    .max(2048)
    .regex(/^https?:\/\/[^\s]+$/, "Use a full http or https URL."),
  provider: z.string().trim().min(2).max(200).optional(),
  summary: z.string().trim().max(2000).optional(),
  deadline: z.string().trim().max(40).optional(),
  opensAt: z.string().trim().max(40).optional(),
  amount: z.string().trim().max(60).optional(),
  currency: z.string().trim().length(3).optional(),
  countries: z.string().trim().max(100).optional(),
  applicantTypes: z.string().trim().max(200).optional(),
  categories: z.string().trim().max(200).optional(),
  applicationUrl: z.string().trim().max(2048).optional(),
});
export type CuratedRow = z.infer<typeof curatedRowSchema>;
