import "server-only";

import { eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";

import type { Database } from "../client";
import { users, type User } from "../schema";

/**
 * Identity repository. It stores no credentials: authentication arrives in P05.
 * Email normalisation happens here and is also enforced by a check constraint,
 * so an inconsistent write fails loudly instead of creating a duplicate account.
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

export async function createUser(db: Database, input: CreateUserInput): Promise<User> {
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
  email: string,
): Promise<User | undefined> {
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
export async function anonymiseUser(db: Database, userId: string): Promise<User> {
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
