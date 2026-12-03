import "server-only";

import { systemContext } from "@/modules/auth/access";
import type { Database } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import * as repo from "@/modules/database/repositories/review";
import type { ChangeImpact, EvidenceClaim } from "@/modules/database/schema";

const INTERNAL = systemContext("background_job");

/**
 * Change impact classification.
 *
 * Anything that could change what a reader is told — money, dates, eligibility,
 * where to apply, who the funder is, whether the programme exists — is material.
 * Formatting, excerpts and extraction noise are not. Unknown fields are treated
 * as material, because a false re-review is cheap and a false "still current"
 * is not.
 */
export interface ChangeClassification {
  readonly impact: ChangeImpact;
  readonly reason: string;
  readonly claims: readonly EvidenceClaim[];
}

const MATERIAL_FIELDS: Record<
  string,
  { readonly claims: readonly EvidenceClaim[]; readonly label: string }
> = {
  deadline: { claims: ["deadline"], label: "deadline" },
  closesat: { claims: ["deadline"], label: "closing date" },
  opensat: { claims: ["opening_date"], label: "opening date" },
  funding: { claims: ["award_amount"], label: "funding" },
  currency: { claims: ["award_amount"], label: "currency" },
  countries: { claims: ["eligible_countries"], label: "eligible countries" },
  applicanttypes: { claims: ["applicant_category"], label: "eligible applicants" },
  applicationurl: { claims: ["application_url"], label: "application URL" },
  providername: { claims: ["provider_identity"], label: "funding provider" },
  title: { claims: ["programme_purpose"], label: "programme title" },
  description: { claims: ["programme_purpose"], label: "programme description" },
  availability: { claims: ["availability"], label: "availability" },
};

const NON_MATERIAL_FIELDS = new Set([
  "excerpt",
  "warnings",
  "suspiciousinstruction",
  "sourcepublishedat",
  "sourceupdatedat",
  "raw",
  "note",
  "confidence",
  "extractedat",
]);

function rootField(field: string): string {
  return field.split(".")[0]?.toLowerCase() ?? field.toLowerCase();
}

export function classifyChange(changedFields: readonly string[]): ChangeClassification {
  const claims = new Set<EvidenceClaim>();
  const material: string[] = [];
  const cosmetic: string[] = [];

  for (const field of changedFields) {
    const root = rootField(field);
    const known = MATERIAL_FIELDS[root];
    if (known) {
      material.push(known.label);
      for (const claim of known.claims) claims.add(claim);
      continue;
    }
    if (NON_MATERIAL_FIELDS.has(root)) {
      cosmetic.push(root);
      continue;
    }
    material.push(root);
  }

  if (material.length === 0) {
    return {
      impact: "non_material",
      reason: `Only presentational fields changed (${cosmetic.join(", ") || "none"}).`,
      claims: [],
    };
  }

  return {
    impact: "material",
    reason: `Material change to ${[...new Set(material)].join(", ")}.`,
    claims: [...claims],
  };
}

export interface SweepResult {
  readonly assessed: number;
  readonly material: number;
  readonly demoted: number;
  readonly tasksCreated: number;
}

/**
 * Classifies discovery changes that have not been assessed yet and acts on the
 * material ones: a review task, a demotion where the record was verified or
 * published, and accepted claims marked for recheck.
 */
export async function sweepMaterialChanges(
  db: Database,
  options: { limit?: number } = {},
): Promise<SweepResult> {
  const changes = await repo.listUnassessedChanges(db, INTERNAL, options.limit ?? 200);
  let material = 0;
  let demoted = 0;
  let tasksCreated = 0;

  for (const change of changes) {
    const classification = classifyChange(change.changedFields);
    if (classification.impact === "material") material += 1;

    let taskId: string | null = null;
    if (classification.impact === "material") {
      const task = await repo.createTaskIfAbsent(db, INTERNAL, {
        taskType: "material_change",
        subjectType: change.opportunityId ? "opportunity" : "candidate",
        subjectId: change.opportunityId ?? change.candidateId,
        priority: 1,
        reason: classification.reason,
        metadata: { changedFields: change.changedFields, changeId: change.changeId },
      });
      if (task) {
        taskId = task.id;
        tasksCreated += 1;
      }

      if (change.opportunityId) {
        const result = await repo.demoteForMaterialChange(db, INTERNAL, {
          opportunityId: change.opportunityId,
          claims: classification.claims,
          reason: classification.reason,
          audit: {
            eventType: "opportunity.demoted_material_change",
            entityType: "opportunity",
            entityId: change.opportunityId,
            metadata: {
              changedFields: change.changedFields,
              changeId: change.changeId,
              from: change.opportunityId,
            },
          },
        });
        if (result.previousStatus !== result.status) demoted += 1;
      }
    }

    await repo.recordChangeAssessment(db, INTERNAL, {
      changeId: change.changeId,
      impact: classification.impact,
      reason: classification.reason,
      reviewTaskId: taskId,
    });
  }

  if (demoted > 0) {
    await recordAuditEvent(db, {
      eventType: "review.material_change_sweep",
      entityType: "system",
      entityRef: "material-change-sweep",
      metadata: { assessed: changes.length, material, demoted, tasksCreated },
    });
  }

  return { assessed: changes.length, material, demoted, tasksCreated };
}
