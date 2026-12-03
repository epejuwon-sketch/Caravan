import "server-only";

import { eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import {
  denyPrivate,
  isSystemContext,
  requireSystemContext,
  type AccessContext,
} from "@/modules/auth/access";

import type { Database } from "../client";
import { users, type User } from "../schema";

/**
 * Identity repository. It stores no credentials: authentication arrives in P05.
 * Email normalisation happens here and is also enforced by a check constraint,
 * so an inconsistent write fails loudly instead of creating a duplicate account.
 *
 * Reads by email are internal-only. A signed-in user cannot enumerate accounts
 * through this module; account self-service goes through the accounts service,
 * which is scoped to the session actor.
 */

export interface CreateUserInput {
  readonly email: string;
  readonly displayName?: string | null;
  readonly preferredCountryCode?: string | null;
  readonly preferredLocale?: string;
  readonly timezone?: string;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function createUser(
  db: Database,
  context: AccessContext,
  input: CreateUserInput,
): Promise<User> {
  requireSystemContext(context, ["account_lifecycle", "admin_console"]);

  const email = input.email.trim();
  const [row] = await db
    .insert(users)
    .values({
      email,
      emailNormalized: normalizeEmail(email),
      displayName: input.displayName ?? null,
      preferredCountryCode: input.preferredCountryCode ?? null,
      ...(input.preferredLocale ? { preferredLocale: input.preferredLocale } : {}),
      ...(input.timezone ? { timezone: input.timezone } : {}),
    })
    .returning();

  if (!row) throw new AppError("User insert returned no row.", { code: "INTERNAL" });
  return row;
}

export async function findUserByEmail(
  db: Database,
  context: AccessContext,
  email: string,
): Promise<User | undefined> {
  requireSystemContext(context, ["authentication", "account_lifecycle", "admin_console"]);

  const [row] = await db
    .select()
    .from(users)
    .where(eq(users.emailNormalized, normalizeEmail(email)))
    .limit(1);
  return row;
}

/**
 * Privacy deletion: the row is retained as a tombstone so audit and application
 * history keep referential integrity, while identifying fields are removed.
 */
export async function anonymiseUser(
  db: Database,
  context: AccessContext,
  userId: string,
): Promise<User> {
  if (!isSystemContext(context) && context.userId !== userId) denyPrivate();
  if (isSystemContext(context)) {
    requireSystemContext(context, ["account_lifecycle", "admin_console"]);
  }

  const placeholder = `deleted+${userId}@invalid.example`;
  const [row] = await db
    .update(users)
    .set({
      email: placeholder,
      emailNormalized: placeholder,
      displayName: null,
      status: "deleted",
      deletedAt: new Date(),
    })
    .where(eq(users.id, userId))
    .returning();

  if (!row) throw new AppError("User not found.", { code: "NOT_FOUND" });
  return row;
}
