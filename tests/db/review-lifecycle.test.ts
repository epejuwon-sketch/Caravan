import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { postgresErrorCode } from "@/modules/database/errors";
import { systemContext } from "@/modules/auth/access";
import { getDatabase, getSqlClient } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import * as repo from "@/modules/database/repositories";
import * as reviewRepo from "@/modules/database/repositories/review";
import { opportunities } from "@/modules/database/schema";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import { runSource } from "@/modules/discovery/ingestion/pipeline";
import { registerSource } from "@/modules/discovery/repositories/sources";
import type { Fetcher, FetchResult } from "@/modules/discovery/retrieval/fetcher";
import type { DiscoverySourceInput } from "@/modules/discovery/schemas";
import { getPublicOpportunity } from "@/modules/opportunities/service";
import { assignReview } from "@/modules/review/assignment";
import { sweepMaterialChanges } from "@/modules/review/changes";
import { recordSourceCheck, sweepSourceFreshness } from "@/modules/review/freshness";
import { getReviewQueue } from "@/modules/review/queue";
import {
  publishOpportunity,
  rejectOpportunity,
  verifyOpportunity,
  withdrawOpportunity,
} from "@/modules/review/verification";
import { revokePermission } from "@/modules/review/authorisation";

import { activateSource } from "./source-helpers";
import { captureError, truncateRegistry } from "./registry-helpers";
import {
  countAudit,
  fullChecklist,
  makeReviewableOpportunity,
  makeReviewerAccount,
} from "./review-helpers";

const ADMIN = systemContext("admin_console");
const DISCOVERY = systemContext("discovery");

const SOURCE_INPUT: DiscoverySourceInput = {
  slug: "lifecycle-source",
  name: "Lifecycle Foundation",
  category: "foundation",
  baseUrl: "https://lifecycle.example.org/grants",
  countryCode: "NG",
  languages: ["en"],
  retrievalMethod: "html",
  strategy: "single_page",
  allowedDomains: ["lifecycle.example.org"],
  pollingIntervalMinutes: 1440,
  reliability: "official_primary",
  config: {},
};

const PAGE = `<!doctype html><html><head>
  <title>Lifecycle Grant | Lifecycle Foundation</title>
  <meta property="og:site_name" content="Lifecycle Foundation">
  <meta property="og:description" content="A grant of up to 1,000,000 naira for small businesses.">
</head><body>
  <p>Applications close on 31 March 2027.</p>
  <a href="/apply">Apply now</a>
</body></html>`;

function fetcher(body = PAGE): Fetcher {
  return {
    async fetch(url) {
      const result: FetchResult = {
        requestedUrl: url,
        finalUrl: url,
        status: 200,
        contentType: "text/html; charset=utf-8",
        body,
        bytes: body.length,
        redirects: [],
        retrievedAt: new Date("2026-06-01T12:00:00Z"),
        attempts: 1,
      };
      return result;
    },
  };
}

async function publishSetup(slug: string) {
  const setup = await makeReviewableOpportunity({ slug });
  await verifyOpportunity(getDatabase(), setup.reviewer, {
    opportunityId: setup.opportunityId,
    checklist: fullChecklist(setup.evidenceIds),
    reason: "Every checklist item is supported by the official page.",
  });
  const publisher = await makeReviewerAccount(`publisher-${slug}@example.com`, [
    "review_queue.read",
    "review_opportunity.publish",
  ]);
  await publishOpportunity(getDatabase(), publisher.actor, {
    opportunityId: setup.opportunityId,
    reason: "Approved for the public catalogue.",
  });
  return { ...setup, publisher };
}

async function insertChange(fields: string[]): Promise<string> {
  const [row] = await getSqlClient().unsafe<{ id: string }[]>(
    `insert into discovery_candidate_changes
       (candidate_id, run_id, previous_sha256, current_sha256, changed_fields,
        previous_values, current_values)
     values ((select id from discovery_candidates order by first_seen_at limit 1),
             (select id from discovery_runs order by started_at limit 1),
             repeat('a', 64), repeat('b', 64), $1::text[], '{}'::jsonb, '{}'::jsonb)
     returning id`,
    [fields],
  );
  return row!.id;
}

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
});

describe("verification", () => {
  it("verifies a record when every checklist item cites accepted evidence", async () => {
    const setup = await makeReviewableOpportunity({ slug: "verify-ok" });

    const result = await verifyOpportunity(getDatabase(), setup.reviewer, {
      opportunityId: setup.opportunityId,
      checklist: fullChecklist(setup.evidenceIds),
      reason: "All seven items are supported by the official page.",
    });

    expect(result.opportunity.status).toBe("verified");
    expect(result.verification.outcome).toBe("verified");
    expect(await countAudit("opportunity.verified")).toBe(1);

    const history = await repo.listOpportunityStatusHistory(
      getDatabase(),
      ADMIN,
      setup.opportunityId,
    );
    expect(history.some((row) => row.toStatus === "verified")).toBe(true);
  });

  it("refuses a checklist that has not assessed every item", async () => {
    const setup = await makeReviewableOpportunity({ slug: "verify-missing" });
    const checklist = fullChecklist(setup.evidenceIds);
    const partial = { items: checklist.items.slice(0, 3) };

    const error = await captureError(
      verifyOpportunity(getDatabase(), setup.reviewer, {
        opportunityId: setup.opportunityId,
        checklist: partial,
        reason: "Only some items were checked.",
      }),
    );
    expect((error as AppError).code).toBe("BAD_REQUEST");
    expect(JSON.stringify((error as AppError).details)).toContain(
      "has not been assessed",
    );
  });

  it("refuses to waive an item that makes a record identifiable", async () => {
    const setup = await makeReviewableOpportunity({ slug: "verify-waive" });
    const checklist = fullChecklist(setup.evidenceIds);
    const items = checklist.items.map((item) =>
      item.key === "provider_identity"
        ? {
            key: item.key,
            status: "not_applicable",
            note: "Could not confirm the funder.",
          }
        : item,
    );

    const error = await captureError(
      verifyOpportunity(getDatabase(), setup.reviewer, {
        opportunityId: setup.opportunityId,
        checklist: { items },
        reason: "Funder identity is uncertain.",
      }),
    );
    expect((error as AppError).code).toBe("BAD_REQUEST");
    expect(JSON.stringify((error as AppError).details)).toContain("cannot be waived");
  });

  it("refuses to verify with a claim that is still pending", async () => {
    const setup = await makeReviewableOpportunity({ slug: "verify-pending" });
    const pending = await repo.addEvidenceClaim(getDatabase(), ADMIN, {
      opportunityId: setup.opportunityId,
      sourceId: setup.sourceId,
      claim: "programme_purpose",
      valueText: "Unreviewed statement",
      excerpt: "The page describes a programme purpose that nobody has accepted yet.",
    });
    const checklist = fullChecklist(setup.evidenceIds);
    const items = checklist.items.map((item) =>
      item.key === "programme_identity"
        ? { key: item.key, status: "satisfied", evidenceId: pending.id }
        : item,
    );

    const error = await captureError(
      verifyOpportunity(getDatabase(), setup.reviewer, {
        opportunityId: setup.opportunityId,
        checklist: { items },
        reason: "Purpose is covered by the pending claim.",
      }),
    );
    expect((error as AppError).code).toBe("BAD_REQUEST");
    expect(JSON.stringify((error as AppError).details)).toContain("not been accepted");
  });

  it("refuses to verify a record whose version changed under the reviewer", async () => {
    const setup = await makeReviewableOpportunity({ slug: "verify-stale" });
    const error = await captureError(
      verifyOpportunity(getDatabase(), setup.reviewer, {
        opportunityId: setup.opportunityId,
        checklist: fullChecklist(setup.evidenceIds),
        reason: "Verifying an out-of-date page.",
        expectedUpdatedAt: new Date("2000-01-01T00:00:00Z").toISOString(),
      }),
    );
    expect((error as AppError).code).toBe("CONFLICT");
  });
});

describe("publication", () => {
  it("separates verification from publication", async () => {
    const setup = await makeReviewableOpportunity({ slug: "publish-permission" });
    await verifyOpportunity(getDatabase(), setup.reviewer, {
      opportunityId: setup.opportunityId,
      checklist: fullChecklist(setup.evidenceIds),
      reason: "Checklist complete.",
    });

    const error = await captureError(
      publishOpportunity(getDatabase(), setup.reviewer, {
        opportunityId: setup.opportunityId,
        reason: "Publishing without the permission.",
      }),
    );
    expect((error as AppError).code).toBe("FORBIDDEN");
  });

  it("refuses to let the verifier publish the record they verified", async () => {
    const setup = await makeReviewableOpportunity({ slug: "publish-second-person" });
    const both = await makeReviewerAccount("verify-and-publish@example.com", [
      "review_queue.read",
      "review_opportunity.verify",
      "review_opportunity.publish",
    ]);

    await verifyOpportunity(getDatabase(), both.actor, {
      opportunityId: setup.opportunityId,
      checklist: fullChecklist(setup.evidenceIds),
      reason: "Checklist complete.",
    });

    const error = await captureError(
      publishOpportunity(getDatabase(), both.actor, {
        opportunityId: setup.opportunityId,
        reason: "Publishing my own verification.",
      }),
    );
    expect((error as AppError).code).toBe("FORBIDDEN");
    expect((error as AppError).details).toMatchObject({
      reason: "SECOND_PERSON_REQUIRED",
    });

    const [row] = await getDatabase()
      .select({ status: opportunities.status })
      .from(opportunities)
      .where(eq(opportunities.id, setup.opportunityId));
    expect(row?.status).toBe("verified");
  });

  it("lets a different reviewer publish and records both identities", async () => {
    const setup = await makeReviewableOpportunity({ slug: "publish-by-other" });
    const verifier = await makeReviewerAccount("verifier-only@example.com", [
      "review_queue.read",
      "review_opportunity.verify",
    ]);
    await verifyOpportunity(getDatabase(), verifier.actor, {
      opportunityId: setup.opportunityId,
      checklist: fullChecklist(setup.evidenceIds),
      reason: "Checklist complete.",
    });

    const publisher = await makeReviewerAccount("publisher-only@example.com", [
      "review_opportunity.publish",
    ]);
    await publishOpportunity(getDatabase(), publisher.actor, {
      opportunityId: setup.opportunityId,
      reason: "Second-person approval.",
    });

    const [row] = await getDatabase()
      .select({ status: opportunities.status })
      .from(opportunities)
      .where(eq(opportunities.id, setup.opportunityId));
    expect(row?.status).toBe("published");

    const [event] = await getSqlClient().unsafe<{ metadata: unknown }[]>(
      `select metadata from audit_events
        where event_type = 'opportunity.published' and entity_id = $1`,
      [setup.opportunityId],
    );
    expect(event?.metadata).toMatchObject({ verifiedBy: verifier.id });
  });

  it("publishes a verified record and records the audit event", async () => {
    const setup = await publishSetup("publish-ok");
    const [row] = await getDatabase()
      .select()
      .from(opportunities)
      .where(eq(opportunities.id, setup.opportunityId));

    expect(row?.status).toBe("published");
    expect(row?.publishedAt).not.toBeNull();
    expect(await countAudit("opportunity.published")).toBe(1);
  });

  it("refuses to publish a record whose source check is overdue", async () => {
    const setup = await makeReviewableOpportunity({ slug: "publish-stale" });
    await verifyOpportunity(getDatabase(), setup.reviewer, {
      opportunityId: setup.opportunityId,
      checklist: fullChecklist(setup.evidenceIds),
      reason: "Checklist complete.",
    });
    await getSqlClient().unsafe(
      `update opportunities set last_source_checked_at = now() - interval '90 days' where id = $1`,
      [setup.opportunityId],
    );
    const publisher = await makeReviewerAccount("publisher-stale@example.com", [
      "review_opportunity.publish",
    ]);

    const error = await captureError(
      publishOpportunity(getDatabase(), publisher.actor, {
        opportunityId: setup.opportunityId,
        reason: "Trying to publish stale content.",
      }),
    );
    expect((error as AppError).code).toBe("CONFLICT");
  });

  it("refuses publication when the publisher's grant was revoked", async () => {
    const setup = await makeReviewableOpportunity({ slug: "publish-revoked" });
    await verifyOpportunity(getDatabase(), setup.reviewer, {
      opportunityId: setup.opportunityId,
      checklist: fullChecklist(setup.evidenceIds),
      reason: "Checklist complete.",
    });
    const publisher = await makeReviewerAccount("revoked-publisher@example.com", [
      "review_opportunity.publish",
    ]);

    await revokePermission(getDatabase(), {
      userId: publisher.id,
      operatorUserId: publisher.operatorId,
      permission: "review_opportunity.publish",
      reason: "Grant withdrawn during the audit.",
    });

    const error = await captureError(
      publishOpportunity(getDatabase(), publisher.actor, {
        opportunityId: setup.opportunityId,
        reason: "Publishing after the grant was revoked.",
      }),
    );
    expect((error as AppError).code).toBe("FORBIDDEN");

    const [row] = await getDatabase()
      .select({ status: opportunities.status })
      .from(opportunities)
      .where(eq(opportunities.id, setup.opportunityId));
    expect(row?.status).toBe("verified");
  });

  it("refuses publication when the record changed after the verification", async () => {
    const setup = await makeReviewableOpportunity({ slug: "publish-changed" });
    const verifier = await makeReviewerAccount("changed-verifier@example.com", [
      "review_queue.read",
      "review_opportunity.verify",
    ]);
    const before = await getDatabase()
      .select({ updatedAt: opportunities.updatedAt })
      .from(opportunities)
      .where(eq(opportunities.id, setup.opportunityId));
    await verifyOpportunity(getDatabase(), verifier.actor, {
      opportunityId: setup.opportunityId,
      checklist: fullChecklist(setup.evidenceIds),
      reason: "Checklist complete.",
    });

    // A material change opened after the decision is the documented way to stop
    // a stale verification from reaching the public catalogue.
    await getSqlClient().unsafe(
      `insert into review_tasks (task_type, subject_type, subject_id, status, priority, reason)
       values ('material_change', 'opportunity', $1, 'open', 1, 'Closing date changed on the official page.')`,
      [setup.opportunityId],
    );

    const publisher = await makeReviewerAccount("changed-publisher@example.com", [
      "review_opportunity.publish",
    ]);
    const error = await captureError(
      publishOpportunity(getDatabase(), publisher.actor, {
        opportunityId: setup.opportunityId,
        reason: "Publishing a record with an open material change.",
        expectedUpdatedAt: before[0]?.updatedAt?.toISOString(),
      }),
    );
    expect((error as AppError).code).toBe("CONFLICT");
  });

  it("refuses publication with a stale version token", async () => {
    const setup = await makeReviewableOpportunity({ slug: "publish-stale-token" });
    await verifyOpportunity(getDatabase(), setup.reviewer, {
      opportunityId: setup.opportunityId,
      checklist: fullChecklist(setup.evidenceIds),
      reason: "Checklist complete.",
    });
    const publisher = await makeReviewerAccount("stale-token@example.com", [
      "review_opportunity.publish",
    ]);

    const error = await captureError(
      publishOpportunity(getDatabase(), publisher.actor, {
        opportunityId: setup.opportunityId,
        reason: "Publishing with a version read before the edit.",
        expectedUpdatedAt: new Date("2020-01-01T00:00:00.000Z").toISOString(),
      }),
    );
    expect((error as AppError).code).toBe("CONFLICT");
  });

  it("refuses to publish a record that was rejected", async () => {
    const setup = await makeReviewableOpportunity({ slug: "publish-rejected" });
    await verifyOpportunity(getDatabase(), setup.reviewer, {
      opportunityId: setup.opportunityId,
      checklist: fullChecklist(setup.evidenceIds),
      reason: "Checklist complete.",
    });
    const rejecter = await makeReviewerAccount("rejecter@example.com", [
      "review_opportunity.reject",
    ]);
    await rejectOpportunity(getDatabase(), rejecter.actor, {
      opportunityId: setup.opportunityId,
      reason: "The page no longer states this award.",
    });

    const publisher = await makeReviewerAccount("after-reject@example.com", [
      "review_opportunity.publish",
    ]);
    const error = await captureError(
      publishOpportunity(getDatabase(), publisher.actor, {
        opportunityId: setup.opportunityId,
        reason: "Publishing a rejected record.",
      }),
    );
    expect((error as AppError).code).toBe("CONFLICT");
  });

  it("refuses a duplicate publication of the same record", async () => {
    const setup = await publishSetup("publish-twice");
    const second = await makeReviewerAccount("second-publisher@example.com", [
      "review_opportunity.publish",
    ]);

    const error = await captureError(
      publishOpportunity(getDatabase(), second.actor, {
        opportunityId: setup.opportunityId,
        reason: "Publishing a record that is already public.",
      }),
    );
    expect((error as AppError).code).toBe("CONFLICT");
    expect(await countAudit("opportunity.published")).toBe(1);
  });

  it("lets exactly one of two concurrent publications succeed", async () => {
    const setup = await makeReviewableOpportunity({ slug: "publish-concurrent" });
    await verifyOpportunity(getDatabase(), setup.reviewer, {
      opportunityId: setup.opportunityId,
      checklist: fullChecklist(setup.evidenceIds),
      reason: "Checklist complete.",
    });
    const first = await makeReviewerAccount("concurrent-a@example.com", [
      "review_opportunity.publish",
    ]);
    const second = await makeReviewerAccount("concurrent-b@example.com", [
      "review_opportunity.publish",
    ]);

    const results = await Promise.allSettled([
      publishOpportunity(getDatabase(), first.actor, {
        opportunityId: setup.opportunityId,
        reason: "Concurrent approval from the first reviewer.",
      }),
      publishOpportunity(getDatabase(), second.actor, {
        opportunityId: setup.opportunityId,
        reason: "Concurrent approval from the second reviewer.",
      }),
    ]);

    const succeeded = results.filter((entry) => entry.status === "fulfilled");
    const failed = results.filter((entry) => entry.status === "rejected");
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(((failed[0] as PromiseRejectedResult).reason as AppError).code).toBe(
      "CONFLICT",
    );
    expect(await countAudit("opportunity.published")).toBe(1);
  });

  it("blocks a direct write that publishes the verifier's own verification", async () => {
    const setup = await makeReviewableOpportunity({ slug: "publish-trigger" });
    await verifyOpportunity(getDatabase(), setup.reviewer, {
      opportunityId: setup.opportunityId,
      checklist: fullChecklist(setup.evidenceIds),
      reason: "Checklist complete.",
    });

    // The service refuses this; the trigger must refuse it too, so a future code
    // path or a manual write cannot satisfy the rule by accident.
    const error = await captureError(
      getSqlClient().unsafe(
        `insert into opportunity_status_history
           (opportunity_id, from_status, to_status, actor_type, actor_user_id, reason)
         values ($1, 'verified', 'published', 'user', $2, 'Direct write.')`,
        [setup.opportunityId, setup.reviewerId],
      ),
    );
    expect(postgresErrorCode(error)).toBe("23514");
  });

  it("withdraws a published record and removes it from the public catalogue", async () => {
    const setup = await publishSetup("withdraw");
    const slug = "withdraw";
    expect(await getPublicOpportunity(getDatabase(), slug)).toBeTruthy();

    const withdrawer = await makeReviewerAccount("withdrawer@example.com", [
      "review_opportunity.withdraw",
    ]);
    await withdrawOpportunity(getDatabase(), withdrawer.actor, {
      opportunityId: setup.opportunityId,
      reason: "The funder withdrew the programme.",
    });

    const [row] = await getDatabase()
      .select()
      .from(opportunities)
      .where(eq(opportunities.id, setup.opportunityId));
    expect(row?.status).toBe("withdrawn");
    expect(row?.publishedAt).not.toBeNull();
    expect(await getPublicOpportunity(getDatabase(), slug)).toBeUndefined();
    expect(await countAudit("opportunity.withdrawn")).toBe(1);
  });
});

describe("material change handling", () => {
  it("suspends a published record when its deadline changes materially", async () => {
    const setup = await publishSetup("material-change");
    const source = await registerSource(getDatabase(), ADMIN, SOURCE_INPUT);
    await activateSource(source.id);
    await runSource(
      getDatabase(),
      DISCOVERY,
      source,
      { trigger: "manual" },
      { fetcher: fetcher() },
    );
    await getSqlClient().unsafe(`update discovery_candidates set opportunity_id = $1`, [
      setup.opportunityId,
    ]);
    await insertChange(["deadline.value"]);

    const first = await sweepMaterialChanges(getDatabase());
    expect(first.material).toBe(1);
    expect(first.demoted).toBe(1);

    const [row] = await getDatabase()
      .select()
      .from(opportunities)
      .where(eq(opportunities.id, setup.opportunityId));
    expect(row?.status).toBe("suspended");

    const tasks = await reviewRepo.listOpenTasks(
      getDatabase(),
      ADMIN,
      "opportunity",
      setup.opportunityId,
    );
    expect(tasks.some((task) => task.taskType === "material_change")).toBe(true);

    const [claim] = await getSqlClient().unsafe<{ status: string }[]>(
      `select status::text from opportunity_evidence
        where opportunity_id = $1 and claim = 'deadline'`,
      [setup.opportunityId],
    );
    expect(claim?.status).toBe("requires_recheck");

    const second = await sweepMaterialChanges(getDatabase());
    expect(second.assessed).toBe(0);
    expect(second.tasksCreated).toBe(0);
  });

  it("closes a task once, with an optimistic version and an audit event", async () => {
    const setup = await publishSetup("task-close");
    const source = await registerSource(getDatabase(), ADMIN, {
      ...SOURCE_INPUT,
      slug: "task-close-source",
    });
    await activateSource(source.id);
    await runSource(
      getDatabase(),
      DISCOVERY,
      source,
      { trigger: "manual" },
      { fetcher: fetcher() },
    );
    await getSqlClient().unsafe(`update discovery_candidates set opportunity_id = $1`, [
      setup.opportunityId,
    ]);
    await insertChange(["deadline.value"]);
    await sweepMaterialChanges(getDatabase());

    const [task] = await reviewRepo.listOpenTasks(
      getDatabase(),
      ADMIN,
      "opportunity",
      setup.opportunityId,
    );
    if (!task) throw new Error("no task opened");

    const closed = await reviewRepo.resolveTask(getDatabase(), ADMIN, {
      taskId: task.id,
      expectedVersion: task.version,
      status: "resolved",
      resolvedByUserId: setup.reviewerId,
      note: "Re-checked the funder page; the new deadline is correct.",
      audit: {
        eventType: "review.task_closed",
        entityType: "opportunity",
        entityId: setup.opportunityId,
        actorType: "user",
        actorUserId: setup.reviewerId,
        metadata: { taskId: task.id },
      },
    });
    expect(closed.status).toBe("resolved");
    expect(closed.version).toBe(task.version + 1);
    expect(await countAudit("review.task_closed")).toBe(1);

    const error = await captureError(
      reviewRepo.resolveTask(getDatabase(), ADMIN, {
        taskId: task.id,
        expectedVersion: task.version,
        status: "resolved",
        resolvedByUserId: setup.reviewerId,
        note: "Stale retry.",
      }),
    );
    expect((error as AppError).code).toBe("CONFLICT");
  });

  it("does not open work for a presentational change", async () => {
    const setup = await publishSetup("cosmetic-change");
    const source = await registerSource(getDatabase(), ADMIN, {
      ...SOURCE_INPUT,
      slug: "cosmetic-source",
    });
    await activateSource(source.id);
    await runSource(
      getDatabase(),
      DISCOVERY,
      source,
      { trigger: "manual" },
      { fetcher: fetcher() },
    );
    await getSqlClient().unsafe(`update discovery_candidates set opportunity_id = $1`, [
      setup.opportunityId,
    ]);
    await insertChange(["excerpt", "warnings"]);

    const result = await sweepMaterialChanges(getDatabase());
    expect(result.material).toBe(0);
    expect(result.tasksCreated).toBe(0);

    const [row] = await getDatabase()
      .select()
      .from(opportunities)
      .where(eq(opportunities.id, setup.opportunityId));
    expect(row?.status).toBe("published");
  });
});

describe("source freshness", () => {
  it("opens a recheck task for an unreachable source without withdrawing the record", async () => {
    const setup = await publishSetup("freshness");
    await recordSourceCheck(getDatabase(), setup.reviewer, {
      sourceId: setup.sourceId,
      outcome: "unreachable",
      note: "The official page returned a 503 error twice.",
    });

    const [source] = await getSqlClient().unsafe<
      {
        status: string;
        last_checked_at: Date;
        last_attempted_at: Date;
      }[]
    >(
      `select status::text, last_checked_at, last_attempted_at
         from opportunity_sources where id = $1`,
      [setup.sourceId],
    );
    expect(source?.status).toBe("unreachable");
    expect(new Date(source!.last_attempted_at).getTime()).toBeGreaterThanOrEqual(
      new Date(source!.last_checked_at).getTime(),
    );

    const sweep = await sweepSourceFreshness(getDatabase());
    expect(sweep.tasksCreated).toBe(1);

    const [row] = await getDatabase()
      .select()
      .from(opportunities)
      .where(eq(opportunities.id, setup.opportunityId));
    expect(row?.status).toBe("published");
  });

  it("does not move the successful check time when a check fails", async () => {
    const setup = await makeReviewableOpportunity({ slug: "freshness-time" });
    const before = await getSqlClient().unsafe<{ last_checked_at: Date }[]>(
      `select last_checked_at from opportunity_sources where id = $1`,
      [setup.sourceId],
    );
    await recordSourceCheck(getDatabase(), setup.reviewer, {
      sourceId: setup.sourceId,
      outcome: "changed",
      note: "The page changed but the new content is unrelated.",
    });
    const after = await getSqlClient().unsafe<{ last_checked_at: Date }[]>(
      `select last_checked_at from opportunity_sources where id = $1`,
      [setup.sourceId],
    );
    expect(new Date(after[0]!.last_checked_at).getTime()).toBe(
      new Date(before[0]!.last_checked_at).getTime(),
    );
  });
});

describe("review queue", () => {
  it("lists pending evidence and supports category and assignment filters", async () => {
    const setup = await makeReviewableOpportunity({ slug: "queue-item" });
    const pending = await repo.addEvidenceClaim(getDatabase(), ADMIN, {
      opportunityId: setup.opportunityId,
      sourceId: setup.sourceId,
      claim: "other",
      valueText: "Something new",
      excerpt: "A new statement awaits a decision from a reviewer.",
    });
    expect(pending.status).toBe("pending");

    const page = await getReviewQueue(getDatabase(), setup.reviewer, {});
    expect(page.total).toBeGreaterThanOrEqual(1);
    expect(page.counts.pending_evidence).toBeGreaterThanOrEqual(1);
    expect(page.rows.some((row) => row.subjectId === setup.opportunityId)).toBe(true);

    const filtered = await getReviewQueue(getDatabase(), setup.reviewer, {
      category: "pending_evidence",
    });
    expect(filtered.rows.every((row) => row.category === "pending_evidence")).toBe(true);

    const unassigned = await getReviewQueue(getDatabase(), setup.reviewer, {
      unassigned: true,
    });
    expect(unassigned.rows.some((row) => row.subjectId === setup.opportunityId)).toBe(
      true,
    );

    const assigner = await makeReviewerAccount("queue-assigner@example.com", [
      "review_candidate.assign",
    ]);
    await assignReview(getDatabase(), assigner.actor, {
      subjectType: "opportunity",
      subjectId: setup.opportunityId,
    });

    const mine = await getReviewQueue(getDatabase(), setup.reviewer, {
      assignedReviewerId: assigner.id,
    });
    expect(mine.rows.some((row) => row.subjectId === setup.opportunityId)).toBe(true);
  });
});
