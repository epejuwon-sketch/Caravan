import "server-only";

import { and, eq, isNull } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import { systemContext } from "@/modules/auth/access";
import type { Actor } from "@/modules/auth/actor";
import type { Database } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import * as repo from "@/modules/database/repositories/review";
import { assertMfaSatisfied, requireStepUp } from "@/modules/security/mfa";
import {
  reviewAssignments,
  users,
  type ReviewerPermission,
} from "@/modules/database/schema";

/**
 * Reviewer authorisation.
 *
 * The reviewer identity always comes from a validated session (`Actor`), never
 * from a request body. Authority is a database grant created by an operator
 * through a server-side process; there is no endpoint that assigns roles.
 */

export interface ReviewerContext {
  readonly userId: string;
  readonly email: string;
  readonly permissions: readonly ReviewerPermission[];
}

/**
 * Permissions whose effect cannot be undone by the person who caused it:
 * a publication, a withdrawal, a verification and the commercial record.
 * These require a recently verified second factor, not just an open session.
 */
const STEP_UP_PERMISSIONS: ReadonlySet<ReviewerPermission> = new Set([
  "review_opportunity.verify",
  "review_opportunity.reject",
  "review_opportunity.publish",
  "review_opportunity.withdraw",
  "source.manage",
  "commercial.manage",
  "platform.operate",
  "data.governance",
]);

export interface ReviewerAccess {
  readonly status: "active" | "suspended" | "revoked";
  readonly permissions: readonly ReviewerPermission[];
  readonly grantedAt: Date;
}

export async function getReviewerAccess(
  db: Database,
  actor: Actor,
): Promise<ReviewerAccess | null> {
  const access = await repo.findReviewerAccess(db, actor, actor.userId);
  if (!access) return null;
  return {
    status: access.status,
    permissions: access.permissions,
    grantedAt: access.grantedAt,
  };
}

/**
 * Returns the reviewer context for an actor, or throws.
 *
 * Suspension is checked on every call, so a suspended reviewer cannot perform
 * a new action even if they still hold an open session.
 */
export async function requireReviewer(
  db: Database,
  actor: Actor,
  permission: ReviewerPermission,
): Promise<ReviewerContext> {
  const access = await repo.findReviewerAccess(db, actor, actor.userId);
  if (!access) {
    throw new AppError("Reviewer access is not provisioned for this account.", {
      code: "FORBIDDEN",
    });
  }
  if (access.status === "suspended") {
    throw new AppError("This reviewer account is suspended.", { code: "FORBIDDEN" });
  }
  if (access.status === "revoked") {
    throw new AppError("This reviewer account has been revoked.", { code: "FORBIDDEN" });
  }
  if (!access.permissions.includes(permission)) {
    throw new AppError(`This action requires the ${permission} permission.`, {
      code: "FORBIDDEN",
      details: { permission },
    });
  }
  await assertMfaSatisfied(db, actor);
  if (STEP_UP_PERMISSIONS.has(permission)) await requireStepUp(db, actor);
  return { userId: actor.userId, email: actor.email, permissions: access.permissions };
}

/**
 * Task closure spans domains (a conflict task, a recheck task, a material-change
 * task), so any reviewer who can act on the underlying work may close it.
 */
export async function requireAnyReviewerPermission(
  db: Database,
  actor: Actor,
  permissions: readonly ReviewerPermission[],
): Promise<ReviewerContext> {
  const access = await repo.findReviewerAccess(db, actor, actor.userId);
  if (!access) {
    throw new AppError("Reviewer access is not provisioned for this account.", {
      code: "FORBIDDEN",
    });
  }
  if (access.status === "suspended") {
    throw new AppError("This reviewer account is suspended.", { code: "FORBIDDEN" });
  }
  if (access.status === "revoked") {
    throw new AppError("This reviewer account has been revoked.", { code: "FORBIDDEN" });
  }
  if (!permissions.some((permission) => access.permissions.includes(permission))) {
    throw new AppError(`This action requires one of: ${permissions.join(", ")}.`, {
      code: "FORBIDDEN",
      details: { permissions },
    });
  }
  return { userId: actor.userId, email: actor.email, permissions: access.permissions };
}

async function requireEligibleOperator(db: Database, userId: string): Promise<void> {
  const [row] = await db
    .select({
      status: users.status,
      emailVerifiedAt: users.emailVerifiedAt,
      deletedAt: users.deletedAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!row || row.deletedAt !== null) {
    throw new AppError("Operator account not found.", { code: "NOT_FOUND" });
  }
  if (row.status !== "active") {
    throw new AppError("Operator account is not active.", { code: "FORBIDDEN" });
  }
  if (!row.emailVerifiedAt) {
    throw new AppError("Operator email must be verified before granting authority.", {
      code: "FORBIDDEN",
    });
  }
}

export interface ProvisionReviewerInput {
  readonly userId: string;
  readonly operatorUserId: string;
  readonly reason: string;
  readonly permissions?: readonly ReviewerPermission[];
}

/**
 * Grants reviewer authority. Internal only: the CLI is the sole caller today,
 * and it runs with database credentials, not through an HTTP route.
 */
export async function provisionReviewer(
  db: Database,
  input: ProvisionReviewerInput,
): Promise<void> {
  await requireEligibleOperator(db, input.operatorUserId);
  const permissions = input.permissions ?? [];

  await repo.grantReviewer(db, systemContext("admin_console"), {
    userId: input.userId,
    grantedByUserId: input.operatorUserId,
    reason: input.reason,
    permissions,
  });

  await recordAuditEvent(db, {
    eventType: "reviewer.granted",
    entityType: "user",
    entityId: input.userId,
    actorType: "user",
    actorUserId: input.operatorUserId,
    metadata: { permissions, reason: input.reason },
  });
}

export async function suspendReviewerAccess(
  db: Database,
  input: { userId: string; operatorUserId: string; reason: string },
): Promise<void> {
  await requireEligibleOperator(db, input.operatorUserId);
  await repo.suspendReviewer(db, systemContext("admin_console"), {
    userId: input.userId,
    actorUserId: input.operatorUserId,
    reason: input.reason,
  });
  await recordAuditEvent(db, {
    eventType: "reviewer.suspended",
    entityType: "user",
    entityId: input.userId,
    actorType: "user",
    actorUserId: input.operatorUserId,
    metadata: { reason: input.reason },
  });
}

export async function reactivateReviewerAccess(
  db: Database,
  input: { userId: string; operatorUserId: string; reason: string },
): Promise<void> {
  await requireEligibleOperator(db, input.operatorUserId);
  await repo.reactivateReviewer(db, systemContext("admin_console"), {
    userId: input.userId,
    actorUserId: input.operatorUserId,
    reason: input.reason,
  });
  await recordAuditEvent(db, {
    eventType: "reviewer.reactivated",
    entityType: "user",
    entityId: input.userId,
    actorType: "user",
    actorUserId: input.operatorUserId,
    metadata: { reason: input.reason },
  });
}

export async function revokeReviewerAccess(
  db: Database,
  input: { userId: string; operatorUserId: string; reason: string },
): Promise<void> {
  await requireEligibleOperator(db, input.operatorUserId);
  await repo.revokeReviewer(db, systemContext("admin_console"), {
    userId: input.userId,
    actorUserId: input.operatorUserId,
    reason: input.reason,
  });
  await recordAuditEvent(db, {
    eventType: "reviewer.revoked",
    entityType: "user",
    entityId: input.userId,
    actorType: "user",
    actorUserId: input.operatorUserId,
    metadata: { reason: input.reason },
  });
}

export async function grantPermission(
  db: Database,
  input: {
    userId: string;
    operatorUserId: string;
    permission: ReviewerPermission;
    reason: string;
  },
): Promise<void> {
  await requireEligibleOperator(db, input.operatorUserId);
  await repo.grantReviewerPermission(db, systemContext("admin_console"), {
    userId: input.userId,
    actorUserId: input.operatorUserId,
    permission: input.permission,
    reason: input.reason,
  });
  await recordAuditEvent(db, {
    eventType: "reviewer.permission_granted",
    entityType: "user",
    entityId: input.userId,
    actorType: "user",
    actorUserId: input.operatorUserId,
    metadata: { permission: input.permission, reason: input.reason },
  });
}

export async function revokePermission(
  db: Database,
  input: {
    userId: string;
    operatorUserId: string;
    permission: ReviewerPermission;
    reason: string;
  },
): Promise<void> {
  await requireEligibleOperator(db, input.operatorUserId);
  await repo.revokeReviewerPermission(db, systemContext("admin_console"), {
    userId: input.userId,
    actorUserId: input.operatorUserId,
    permission: input.permission,
    reason: input.reason,
  });
  await recordAuditEvent(db, {
    eventType: "reviewer.permission_revoked",
    entityType: "user",
    entityId: input.userId,
    actorType: "user",
    actorUserId: input.operatorUserId,
    metadata: { permission: input.permission, reason: input.reason },
  });
}

/** Resolves a user by email for the provisioning CLI. */
export async function findUserByEmail(db: Database, email: string) {
  const normalized = email.trim().toLowerCase();
  const [row] = await db
    .select({ id: users.id, email: users.email, status: users.status })
    .from(users)
    .where(eq(users.emailNormalized, normalized))
    .limit(1);
  return row;
}

export async function listActiveAssignmentsFor(db: Database, reviewerUserId: string) {
  return db
    .select()
    .from(reviewAssignments)
    .where(
      and(
        eq(reviewAssignments.reviewerUserId, reviewerUserId),
        isNull(reviewAssignments.releasedAt),
      ),
    );
}
