import "server-only";

import { z } from "zod";

import { AppError } from "@/lib/errors";

import {
  discoveryRetrievalMethod,
  discoveryStrategy,
  sourceComplianceStatus,
  type SourceComplianceStatus,
} from "@/modules/database/schema";

import type { SourceStatus } from "./lifecycle";

/**
 * The governance manifest.
 *
 * A source's compliance findings and activation decision are made by a person
 * and written to the database. The database is not the only place they need to
 * exist: a rebuilt environment starts empty, and re-deriving the decisions from
 * memory is how an unreviewed source quietly becomes crawlable. The manifest is
 * the committed, reviewable record of those decisions, and `source-manifest`
 * replays it.
 *
 * The manifest never carries secrets, never creates a source, and never
 * overrides a newer decision recorded in the database.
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

const isoDate = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use an ISO date (YYYY-MM-DD).")
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), "Use a real date.");

export const governanceDecision = [
  "approved",
  "approved_with_restrictions",
  "under_review",
  "rejected",
  "blocked",
] as const;

export type GovernanceDecision = (typeof governanceDecision)[number];

/**
 * What the reviewer actually saw when reading `robots.txt`. `no_robots_txt`
 * and `not_a_robots_file` are recorded separately because the second one is a
 * site-integrity signal, not a permissive default.
 */
export const robotsObservation = [
  "allowed_all",
  "disallowed_paths",
  "no_robots_txt",
  "not_a_robots_file",
  "redirects_to_sign_in",
] as const;

export type RobotsObservation = (typeof robotsObservation)[number];

const sourceEntry = z
  .object({
    slug: z
      .string()
      .trim()
      .min(2)
      .max(120)
      .regex(/^[a-z0-9][a-z0-9-]*$/, "Use lowercase letters, digits and hyphens."),
    publisher: z.string().trim().min(2).max(200),
    countryCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/),
    domains: z.array(domain).min(1).max(20),
    opportunitiesUrl: httpsUrl,
    retrieval: z.object({
      method: z.enum(discoveryRetrievalMethod),
      strategy: z.enum(discoveryStrategy),
      pollingIntervalMinutes: z.number().int().min(15).max(10080),
      /** Operational limits the reviewer imposed, in the reviewer's words. */
      restrictions: z.array(z.string().trim().min(3).max(300)).max(12).default([]),
    }),
    decision: z.enum(governanceDecision),
    terms: z.object({
      status: z.enum(sourceComplianceStatus.enumValues),
      evidenceUrl: httpsUrl,
      observed: z.string().trim().min(10).max(600),
    }),
    robots: z.object({
      status: z.enum(sourceComplianceStatus.enumValues),
      evidenceUrl: httpsUrl,
      observed: z.enum(robotsObservation),
      note: z.string().trim().max(600).optional(),
    }),
    review: z.object({
      /** Accountable reviewer, or the accountable reference for an agent run. */
      reviewedBy: z.string().trim().min(3).max(200),
      reviewedAt: isoDate,
      reason: z.string().trim().min(20).max(2000),
    }),
    /** A review older than this is treated as stale and cannot be applied. */
    evidenceMaxAgeDays: z.number().int().min(1).max(730).default(180),
  })
  .strict();

const SECRET_KEY =
  /(secret|token|password|passwd|api[-_]?key|credential|private[-_]?key)/i;

function findSecretKey(value: unknown, path: string): string | null {
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      const found = findSecretKey(item, `${path}[${index}]`);
      if (found) return found;
    }
    return null;
  }
  if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (SECRET_KEY.test(key)) return `${path}.${key}`;
      const found = findSecretKey(item, `${path}.${key}`);
      if (found) return found;
    }
  }
  return null;
}

function hostOf(url: string): string {
  return new URL(url).hostname.toLowerCase();
}

export const sourceGovernanceManifestSchema = z
  .object({
    manifestVersion: z
      .string()
      .trim()
      .regex(/^\d+\.\d+\.\d+$/, "Use a semantic version."),
    updatedAt: isoDate,
    /** How reviewers are identified. Recorded so the rule is not folklore. */
    reviewerPolicy: z.string().trim().min(10).max(600),
    sources: z.array(sourceEntry).min(1),
  })
  .strict()
  .superRefine((manifest, ctx) => {
    const seen = new Set<string>();
    for (const [index, entry] of manifest.sources.entries()) {
      const at = `sources[${index}]`;

      if (seen.has(entry.slug)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [at, "slug"],
          message: `Duplicate manifest entry for "${entry.slug}".`,
        });
      }
      seen.add(entry.slug);

      if (!entry.domains.includes(hostOf(entry.opportunitiesUrl))) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [at, "opportunitiesUrl"],
          message: "The opportunities URL is not inside the entry's domains.",
        });
      }

      if (
        (entry.decision === "approved" ||
          entry.decision === "approved_with_restrictions") &&
        (entry.terms.status !== "permitted" || entry.robots.status !== "permitted")
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [at, "decision"],
          message:
            "An approved entry needs permitted terms and a permitted robots finding.",
        });
      }

      if (entry.review.reviewedAt > manifest.updatedAt) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [at, "review", "reviewedAt"],
          message: "A review cannot be newer than the manifest's updatedAt.",
        });
      }

      if (
        entry.robots.observed === "not_a_robots_file" &&
        entry.decision.startsWith("approved")
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [at, "robots", "observed"],
          message:
            "A source whose robots.txt is not a robots file cannot be approved without a fresh review.",
        });
      }
    }
  });

export type SourceGovernanceManifest = z.infer<typeof sourceGovernanceManifestSchema>;
export type ManifestSourceEntry = SourceGovernanceManifest["sources"][number];

/**
 * The status a decision asks for. `rejected` retires the source: it is not a
 * judgement about the publisher, only that this registry will not use it.
 */
export const DECISION_STATUS: Record<GovernanceDecision, SourceStatus> = {
  approved: "active",
  approved_with_restrictions: "active",
  under_review: "under_review",
  rejected: "retired",
  blocked: "blocked",
};

export function complianceFor(entry: ManifestSourceEntry): {
  readonly terms: SourceComplianceStatus;
  readonly robots: SourceComplianceStatus;
} {
  return { terms: entry.terms.status, robots: entry.robots.status };
}

export function parseManifest(input: unknown): SourceGovernanceManifest {
  const secret = findSecretKey(input, "manifest");
  if (secret) {
    throw new AppError(`The manifest must not contain secrets (found "${secret}").`, {
      code: "BAD_REQUEST",
    });
  }
  return sourceGovernanceManifestSchema.parse(input);
}

/** A review date plus its validity window, compared at day granularity. */
export function reviewExpiry(reviewedAt: string, evidenceMaxAgeDays: number): Date {
  const start = Date.parse(`${reviewedAt}T00:00:00Z`);
  return new Date(start + evidenceMaxAgeDays * 86_400_000);
}

export function isReviewStale(
  entry: ManifestSourceEntry,
  now: Date = new Date(),
): boolean {
  return reviewExpiry(entry.review.reviewedAt, entry.evidenceMaxAgeDays) < now;
}
