import "./load-env";

/**
 * Source governance from the command line.
 *
 *   npm run source:govern -- seed
 *   npm run source:govern -- list
 *   npm run source:govern -- inspect --slug lsetf
 *   npm run source:govern -- review --slug lsetf \
 *     --terms permitted --robots permitted \
 *     --evidence https://lsetf.ng/robots.txt \
 *     --reason "Reviewed robots.txt and privacy policy; content paths permitted." \
 *     --notes "No published terms of use. Crawl-delay 10 is honoured."
 *   npm run source:govern -- activate --slug lsetf \
 *     --reason "Pilot activation after compliance review."
 *
 * There is deliberately no HTTP route for these acts. Activation is a reviewed
 * decision, so it is taken from a shell an operator controls, and every change
 * is written to `discovery_source_reviews` and `audit_events`.
 */
import {
  closeDatabase,
  getDatabase,
  isDatabaseConfigured,
} from "@/modules/database/client";
import { systemContext } from "@/modules/auth/access";
import {
  activationBlockers,
  transitionSource,
  type SourceStatus,
} from "@/modules/discovery/governance/lifecycle";
import { sourceHealthReport } from "@/modules/discovery/governance/health";
import { seedCuratedRegisterSource } from "@/modules/discovery/curated-source";
import { seedNigerianFundingSources } from "@/modules/discovery/nigeria-sources";
import {
  findSourceBySlug,
  listSources,
  recordComplianceReview,
} from "@/modules/discovery/repositories/sources";
import type { SourceComplianceStatus } from "@/modules/database/schema";

const ADMIN = systemContext("admin_console");

const COMPLIANCE: readonly SourceComplianceStatus[] = [
  "not_reviewed",
  "permitted",
  "restricted",
  "prohibited",
];

const STATUSES: readonly SourceStatus[] = [
  "discovered",
  "under_review",
  "active",
  "paused",
  "degraded",
  "blocked",
  "failed",
  "retired",
];

interface Options {
  readonly command: string;
  readonly slug: string | null;
  readonly to: string | null;
  readonly terms: string | null;
  readonly robots: string | null;
  readonly evidence: string | null;
  readonly reason: string | null;
  readonly notes: string | null;
}

function parse(argv: readonly string[]): Options {
  const [command = "list", ...rest] = argv;
  const flags = new Map<string, string>();
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    if (!token || !token.startsWith("--")) continue;
    const key = token.slice(2);
    const value = rest[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`--${key} needs a value.`);
    }
    flags.set(key, value);
    index += 1;
  }
  return {
    command,
    slug: flags.get("slug") ?? null,
    to: flags.get("to") ?? null,
    terms: flags.get("terms") ?? null,
    robots: flags.get("robots") ?? null,
    evidence: flags.get("evidence") ?? null,
    reason: flags.get("reason") ?? null,
    notes: flags.get("notes") ?? null,
  };
}

function requireFlag(value: string | null, name: string): string {
  if (!value) throw new Error(`--${name} is required for this command.`);
  return value;
}

async function main() {
  if (!isDatabaseConfigured()) throw new Error("DATABASE_URL is not configured.");
  const options = parse(process.argv.slice(2));
  const db = getDatabase();

  try {
    if (options.command === "seed") {
      const result = await seedNigerianFundingSources(db, ADMIN);
      const curated = await seedCuratedRegisterSource(db, ADMIN);
      console.log(
        `Registered ${result.registered.length} source(s): ${result.registered.join(", ") || "none"}`,
      );
      console.log(
        `Curated register source: ${curated.slug} (${curated.created ? "registered" : "already present"})`,
      );
      console.log(
        `Skipped ${result.skipped.length} source(s) already present: ${result.skipped.join(", ") || "none"}`,
      );
      for (const failure of result.failures) {
        console.error(`FAILED ${failure.slug}: ${failure.error}`);
      }
      if (result.failures.length > 0) process.exitCode = 1;
      return;
    }

    if (options.command === "list") {
      const sources = await listSources(db, ADMIN);
      for (const source of sources) {
        const blockers = activationBlockers(source);
        console.log(
          [
            source.slug.padEnd(28),
            source.status.padEnd(12),
            `health=${source.health}`.padEnd(16),
            `reliability=${source.reliabilityGrade}`.padEnd(22),
            `terms=${source.termsReviewStatus}`.padEnd(18),
            `robots=${source.robotsReviewStatus}`,
            blockers.length > 0 ? `  blockers: ${blockers.join(" ")}` : "",
          ].join(" "),
        );
      }
      return;
    }

    const slug = requireFlag(options.slug, "slug");
    const source = await findSourceBySlug(db, ADMIN, slug);
    if (!source) throw new Error(`No discovery source with slug "${slug}".`);

    if (options.command === "inspect") {
      console.log(JSON.stringify(source, null, 2));
      const health = await sourceHealthReport(db, ADMIN, source.id);
      console.log(JSON.stringify({ health }, null, 2));
      return;
    }

    if (options.command === "review") {
      const terms = options.terms ?? source.termsReviewStatus;
      const robots = options.robots ?? source.robotsReviewStatus;
      if (!COMPLIANCE.includes(terms as SourceComplianceStatus)) {
        throw new Error(`--terms must be one of ${COMPLIANCE.join(", ")}.`);
      }
      if (!COMPLIANCE.includes(robots as SourceComplianceStatus)) {
        throw new Error(`--robots must be one of ${COMPLIANCE.join(", ")}.`);
      }
      const updated = await recordComplianceReview(db, ADMIN, {
        sourceId: source.id,
        termsReviewStatus: terms as SourceComplianceStatus,
        robotsReviewStatus: robots as SourceComplianceStatus,
        reason: requireFlag(options.reason, "reason"),
        evidenceUrl: options.evidence,
        evidenceNotes: options.notes,
      });
      console.log(
        `Recorded review for ${updated.slug}: terms=${updated.termsReviewStatus} robots=${updated.robotsReviewStatus}`,
      );
      return;
    }

    if (options.command === "activate" || options.command === "transition") {
      const to =
        options.command === "activate" ? "active" : requireFlag(options.to, "to");
      if (!STATUSES.includes(to as SourceStatus)) {
        throw new Error(`--to must be one of ${STATUSES.join(", ")}.`);
      }
      const result = await transitionSource(db, ADMIN, {
        sourceId: source.id,
        to: to as SourceStatus,
        reason: requireFlag(options.reason, "reason"),
        evidenceUrl: options.evidence,
        evidenceNotes: options.notes,
      });
      console.log(
        `Transitioned ${result.source.slug} to ${result.source.status} (decision ${result.decision}).`,
      );
      return;
    }

    throw new Error(
      `Unknown command "${options.command}". Use list, inspect, review, activate or transition.`,
    );
  } finally {
    await closeDatabase();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
