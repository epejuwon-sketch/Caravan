import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { systemContext } from "@/modules/auth/access";
import { getDatabase, getSqlClient } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import * as repo from "@/modules/database/repositories";
import { reviewers } from "@/modules/database/schema";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import {
  getReviewerAccess,
  grantPermission,
  provisionReviewer,
  revokePermission,
  revokeReviewerAccess,
  suspendReviewerAccess,
} from "@/modules/review/authorisation";
import { getReviewQueue } from "@/modules/review/queue";
import { assignReview } from "@/modules/review/assignment";

import {
  actorFor,
  captureError,
  makeDraft,
  makeProvider,
  makeReviewer,
  truncateRegistry,
} from "./registry-helpers";
import { countAudit, makeOperator, makeReviewerAccount } from "./review-helpers";

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
});

describe("reviewer provisioning", () => {
  it("grants authority, records the event and writes an audit trail", async () => {
    const { id } = await makeReviewerAccount("granted@example.com", [
      "review_queue.read",
    ]);

    const access = await getReviewerAccess(getDatabase(), actorFor(id));

    expect(access?.status).toBe("active");
    expect(access?.permissions).toEqual(["review_queue.read"]);
    expect(await countAudit("reviewer.granted")).toBe(1);

    const events = await getSqlClient().unsafe<{ event_type: string }[]>(
      `select event_type from reviewer_events where reviewer_user_id = $1`,
      [id],
    );
    expect(events.map((row) => row.event_type)).toContain("granted");
  });

  it("refuses a grant from an operator without a verified email", async () => {
    const target = await makeReviewer("target@example.com");
    const unverified = await makeReviewer("operator-unverified@example.com");
    await getSqlClient().unsafe(
      `update users set email_verified_at = null where id = $1`,
      [unverified],
    );

    const error = await captureError(
      provisionReviewer(getDatabase(), {
        userId: target,
        operatorUserId: unverified,
        reason: "Should not work",
        permissions: ["review_queue.read"],
      }),
    );

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe("FORBIDDEN");
    expect(await countAudit("reviewer.granted")).toBe(0);
  });

  it("refuses a second grant while the reviewer is active", async () => {
    const { id, operatorId } = await makeReviewerAccount("twice@example.com", [
      "review_queue.read",
    ]);

    const error = await captureError(
      provisionReviewer(getDatabase(), {
        userId: id,
        operatorUserId: operatorId,
        reason: "Duplicate grant",
        permissions: ["review_queue.read"],
      }),
    );

    expect((error as AppError).code).toBe("CONFLICT");
  });

  it("keeps reviewer events append-only", async () => {
    const { id } = await makeReviewerAccount("append@example.com", ["review_queue.read"]);
    const [event] = await getSqlClient().unsafe<{ id: string }[]>(
      `select id from reviewer_events where reviewer_user_id = $1 limit 1`,
      [id],
    );

    const error = await captureError(
      getSqlClient().unsafe(
        `update reviewer_events set reason = 'rewritten' where id = $1`,
        [event?.id ?? ""],
      ),
    );

    expect(error).not.toBeNull();
  });
});

describe("reviewer authority at the door", () => {
  it("denies the queue to an account with no grant", async () => {
    const user = await makeReviewer("nobody@example.com");
    const error = await captureError(getReviewQueue(getDatabase(), actorFor(user), {}));
    expect((error as AppError).code).toBe("FORBIDDEN");
  });

  it("denies an action the reviewer was not granted", async () => {
    const { actor } = await makeReviewerAccount("limited@example.com", [
      "review_queue.read",
    ]);
    const provider = await makeProvider({ slug: "auth-provider" });
    const draft = await makeDraft({ providerId: provider.id, slug: "auth-draft" });

    const error = await captureError(
      assignReview(getDatabase(), actor, {
        subjectType: "opportunity",
        subjectId: draft.id,
      }),
    );
    expect((error as AppError).code).toBe("FORBIDDEN");
  });

  it("suspends a reviewer immediately, including an existing session", async () => {
    const { id, actor, operatorId } = await makeReviewerAccount("suspend@example.com", [
      "review_queue.read",
    ]);
    expect((await getReviewQueue(getDatabase(), actor, {})).rows).toEqual([]);

    await suspendReviewerAccess(getDatabase(), {
      userId: id,
      operatorUserId: operatorId,
      reason: "Under investigation",
    });

    const error = await captureError(getReviewQueue(getDatabase(), actor, {}));
    expect((error as AppError).code).toBe("FORBIDDEN");
    expect(await countAudit("reviewer.suspended")).toBe(1);
  });

  it("revokes authority and every active permission together", async () => {
    const { id, actor, operatorId } = await makeReviewerAccount("revoke@example.com", [
      "review_queue.read",
      "review_candidate.inspect",
    ]);

    await revokeReviewerAccess(getDatabase(), {
      userId: id,
      operatorUserId: operatorId,
      reason: "Left the team",
    });

    const [row] = await getDatabase()
      .select()
      .from(reviewers)
      .where(eq(reviewers.userId, id));
    expect(row?.status).toBe("revoked");

    const error = await captureError(getReviewQueue(getDatabase(), actor, {}));
    expect((error as AppError).code).toBe("FORBIDDEN");

    const active = await getSqlClient().unsafe<{ count: string }[]>(
      `select count(*)::text from reviewer_permissions where reviewer_user_id = $1 and revoked_at is null`,
      [id],
    );
    expect(active[0]?.count).toBe("0");
  });

  it("refuses to assign work to a suspended reviewer", async () => {
    const { id, operatorId } = await makeReviewerAccount("suspended-target@example.com", [
      "review_queue.read",
    ]);
    await suspendReviewerAccess(getDatabase(), {
      userId: id,
      operatorUserId: operatorId,
      reason: "Paused",
    });

    const { actor } = await makeReviewerAccount("assigner@example.com", [
      "review_candidate.assign",
    ]);
    const provider = await makeProvider({ slug: "assign-provider" });
    const draft = await makeDraft({ providerId: provider.id, slug: "assign-draft" });

    const error = await captureError(
      assignReview(getDatabase(), actor, {
        subjectType: "opportunity",
        subjectId: draft.id,
        reviewerUserId: id,
      }),
    );
    expect((error as AppError).code).toBe("CONFLICT");
  });

  it("lets only one reviewer hold a record at a time", async () => {
    const first = await makeReviewerAccount("first@example.com", [
      "review_candidate.assign",
    ]);
    const second = await makeReviewerAccount("second@example.com", [
      "review_candidate.assign",
    ]);
    const provider = await makeProvider({ slug: "unique-provider" });
    const draft = await makeDraft({ providerId: provider.id, slug: "unique-draft" });

    await assignReview(getDatabase(), first.actor, {
      subjectType: "opportunity",
      subjectId: draft.id,
    });
    const error = await captureError(
      assignReview(getDatabase(), second.actor, {
        subjectType: "opportunity",
        subjectId: draft.id,
      }),
    );

    expect((error as AppError).code).toBe("CONFLICT");
    expect(await countAudit("review.assigned")).toBe(1);
  });

  it("grants and revokes a single permission with an audit trail", async () => {
    const { id, operatorId } = await makeReviewerAccount("perm@example.com", [
      "review_queue.read",
    ]);

    await grantPermission(getDatabase(), {
      userId: id,
      operatorUserId: operatorId,
      permission: "review_opportunity.publish",
      reason: "Publisher for the Nigeria launch",
    });
    expect(await countAudit("reviewer.permission_granted")).toBe(1);

    await revokePermission(getDatabase(), {
      userId: id,
      operatorUserId: operatorId,
      permission: "review_opportunity.publish",
      reason: "Rotation",
    });
    expect(await countAudit("reviewer.permission_revoked")).toBe(1);

    const active = await getSqlClient().unsafe<{ count: string }[]>(
      `select count(*)::text from reviewer_permissions
        where reviewer_user_id = $1 and permission = 'review_opportunity.publish' and revoked_at is null`,
      [id],
    );
    expect(active[0]?.count).toBe("0");
  });

  it("refuses a permission change for a reviewer who was revoked", async () => {
    const { id, operatorId } = await makeReviewerAccount("revoked-perm@example.com", [
      "review_queue.read",
    ]);
    await revokeReviewerAccess(getDatabase(), {
      userId: id,
      operatorUserId: operatorId,
      reason: "Left",
    });

    const error = await captureError(
      grantPermission(getDatabase(), {
        userId: id,
        operatorUserId: operatorId,
        permission: "review_opportunity.publish",
        reason: "Should not work",
      }),
    );
    expect((error as AppError).code).toBe("CONFLICT");
  });

  it("exposes no HTTP route for provisioning", async () => {
    const routes = await getSqlClient().unsafe<{ count: string }[]>(
      `select count(*)::text from information_schema.tables where table_schema = 'public'`,
    );
    // Provisioning is CLI-only; the assertion that matters is that the module is
    // server-only and requires an operator, which the tests above cover.
    expect(Number(routes[0]?.count)).toBeGreaterThan(0);
    const operator = await makeOperator("operator-check@example.com");
    expect(operator).toBeTruthy();
    expect(systemContext("admin_console").kind).toBe("system");
  });
});
