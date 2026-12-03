import "./load-env";

/**
 * Provisions reviewer authority from the command line.
 *
 *   REVIEWER_PROVISIONING_ENABLED=true npm run reviewer:provision -- \
 *     grant --email reviewer@example.org --operator admin@example.org \
 *     --reason "Evidence review team" [--permissions review_queue.read,...] [--base]
 *
 *   ... suspend | reactivate | revoke | grant-permission | revoke-permission | list
 *
 * This is the only provisioning path. There is deliberately no HTTP route that
 * assigns reviewer authority: an operator with database access runs this, and
 * every change is written to `reviewer_events` and `audit_events`.
 */
import {
  closeDatabase,
  getDatabase,
  isDatabaseConfigured,
} from "@/modules/database/client";
import {
  findUserByEmail,
  grantPermission,
  provisionReviewer,
  reactivateReviewerAccess,
  revokePermission,
  revokeReviewerAccess,
  suspendReviewerAccess,
} from "@/modules/review/authorisation";
import {
  BASE_REVIEWER_PERMISSIONS,
  ELEVATED_REVIEWER_PERMISSIONS,
  isReviewerPermission,
} from "@/modules/review/permissions";
import * as repo from "@/modules/database/repositories/review";
import { systemContext } from "@/modules/auth/access";
import type { ReviewerPermission } from "@/modules/database/schema";

interface Arguments {
  readonly command: string;
  readonly email: string | null;
  readonly operator: string | null;
  readonly reason: string | null;
  readonly permission: string | null;
  readonly permissions: string | null;
  readonly base: boolean;
  readonly elevated: boolean;
}

function parseArguments(argv: readonly string[]): Arguments {
  const get = (flag: string): string | null => {
    const index = argv.indexOf(flag);
    return index >= 0 ? (argv[index + 1] ?? null) : null;
  };
  return {
    command: argv[0] ?? "",
    email: get("--email"),
    operator: get("--operator"),
    reason: get("--reason"),
    permission: get("--permission"),
    permissions: get("--permissions"),
    base: argv.includes("--base"),
    elevated: argv.includes("--elevated"),
  };
}

function parsePermissions(args: Arguments): ReviewerPermission[] {
  const list = new Set<ReviewerPermission>();
  if (args.base) for (const permission of BASE_REVIEWER_PERMISSIONS) list.add(permission);
  if (args.elevated) {
    for (const permission of ELEVATED_REVIEWER_PERMISSIONS) list.add(permission);
  }
  for (const value of (args.permissions ?? "").split(",")) {
    const trimmed = value.trim();
    if (!trimmed) continue;
    if (!isReviewerPermission(trimmed)) {
      throw new Error(`Unknown reviewer permission: ${trimmed}`);
    }
    list.add(trimmed);
  }
  return [...list];
}

function fail(message: string): never {
  console.error(JSON.stringify({ event: "reviewer_provision_failed", message }));
  process.exit(1);
}

async function main(): Promise<void> {
  if (process.env.REVIEWER_PROVISIONING_ENABLED !== "true") {
    fail("Set REVIEWER_PROVISIONING_ENABLED=true to run this command.");
  }
  if (!isDatabaseConfigured()) fail("DATABASE_URL is not configured.");

  const args = parseArguments(process.argv.slice(2));
  if (!args.email) fail("--email is required.");
  if (!args.operator) fail("--operator is required.");

  const db = getDatabase();
  const [target, operator] = await Promise.all([
    findUserByEmail(db, args.email),
    findUserByEmail(db, args.operator),
  ]);
  if (!target) fail(`No account exists for ${args.email}.`);
  if (!operator) fail(`No operator account exists for ${args.operator}.`);

  switch (args.command) {
    case "grant": {
      if (!args.reason) fail("--reason is required for a grant.");
      const permissions = parsePermissions(args);
      if (permissions.length === 0) {
        fail("Grant at least one permission (use --base or --permissions).");
      }
      await provisionReviewer(db, {
        userId: target.id,
        operatorUserId: operator.id,
        reason: args.reason,
        permissions,
      });
      console.log(
        JSON.stringify({ event: "reviewer_granted", userId: target.id, permissions }),
      );
      break;
    }
    case "suspend":
    case "reactivate":
    case "revoke": {
      if (!args.reason) fail(`--reason is required for ${args.command}.`);
      const input = {
        userId: target.id,
        operatorUserId: operator.id,
        reason: args.reason,
      };
      if (args.command === "suspend") await suspendReviewerAccess(db, input);
      if (args.command === "reactivate") await reactivateReviewerAccess(db, input);
      if (args.command === "revoke") await revokeReviewerAccess(db, input);
      console.log(
        JSON.stringify({ event: `reviewer_${args.command}`, userId: target.id }),
      );
      break;
    }
    case "grant-permission":
    case "revoke-permission": {
      if (!args.permission || !isReviewerPermission(args.permission)) {
        fail("--permission must be a known reviewer permission.");
      }
      if (!args.reason) fail("--reason is required.");
      const input = {
        userId: target.id,
        operatorUserId: operator.id,
        permission: args.permission,
        reason: args.reason,
      };
      if (args.command === "grant-permission") await grantPermission(db, input);
      else await revokePermission(db, input);
      console.log(
        JSON.stringify({
          event: args.command,
          userId: target.id,
          permission: args.permission,
        }),
      );
      break;
    }
    case "list": {
      const directory = await repo.listReviewerDirectory(
        db,
        systemContext("admin_console"),
      );
      console.log(JSON.stringify({ event: "reviewers", reviewers: directory }, null, 2));
      break;
    }
    default:
      fail(
        "Unknown command. Use grant, suspend, reactivate, revoke, grant-permission, revoke-permission or list.",
      );
  }
}

main()
  .catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: "reviewer_provision_failed",
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
