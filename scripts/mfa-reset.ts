import "./load-env";

/**
 * Recovery path for an operator who lost both their authenticator and recovery
 * codes. It requires database access, is not exposed over HTTP, and leaves an
 * audit event.
 *
 *   npm run mfa:reset -- --email operator@example.org --confirm
 *
 * This is not a hidden bypass: the account still needs its password, and the
 * reset is recorded against the account.
 */
import { eq } from "drizzle-orm";

import {
  closeDatabase,
  getDatabase,
  isDatabaseConfigured,
} from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import { mfaRecoveryCodes, userMfa, users } from "@/modules/database/schema";

async function main(): Promise<void> {
  if (!isDatabaseConfigured()) {
    console.log(JSON.stringify({ event: "mfa_reset", state: "NOT_CONFIGURED" }));
    process.exitCode = 1;
    return;
  }

  const args = process.argv.slice(2);
  const emailArg = args.find((arg) => arg.startsWith("--email="));
  const email = emailArg?.split("=")[1]?.trim().toLowerCase();
  if (!email || !args.includes("--confirm")) {
    console.error(
      JSON.stringify({
        event: "mfa_reset_refused",
        message: "Pass --email=<address> --confirm to remove a second factor.",
      }),
    );
    process.exitCode = 2;
    return;
  }

  const db = getDatabase();
  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email));
  if (!user) {
    console.error(
      JSON.stringify({ event: "mfa_reset_refused", message: "No such account." }),
    );
    process.exitCode = 3;
    return;
  }

  await db.delete(mfaRecoveryCodes).where(eq(mfaRecoveryCodes.userId, user.id));
  await db.delete(userMfa).where(eq(userMfa.userId, user.id));
  await recordAuditEvent(db, {
    eventType: "mfa.reset_by_operator",
    entityType: "user",
    entityId: user.id,
    actorType: "system",
    metadata: { method: "cli" },
  });
  console.log(JSON.stringify({ event: "mfa_reset", state: "REMOVED", userId: user.id }));
}

main()
  .catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: "mfa_reset_failed",
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
