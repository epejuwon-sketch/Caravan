import "server-only";

import { and, desc, eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import type { Database } from "@/modules/database/client";
import { applications, applicationNotes } from "@/modules/database/schema";
import { requireReviewer } from "@/modules/review/authorisation";

import { requireApplication } from "./access";

/**
 * Application notes.
 *
 * Two visibilities exist and the boundary is enforced on read, not in the
 * interface: an applicant never receives an internal note, even if a future
 * screen asks for every note on the application.
 */

export interface AddNoteInput {
  readonly applicationId: string;
  readonly body: string;
  readonly visibility?: "applicant" | "internal" | undefined;
}

const MAX_BODY = 10_000;

export async function addNote(
  db: Database,
  actor: Actor,
  input: AddNoteInput,
): Promise<{ readonly id: string }> {
  const body = input.body.trim();
  if (body === "") throw new AppError("Write something first.", { code: "BAD_REQUEST" });
  if (body.length > MAX_BODY)
    throw new AppError("That note is too long.", { code: "BAD_REQUEST" });

  const visibility = input.visibility ?? "applicant";

  if (visibility === "internal") {
    await requireReviewer(db, actor, "application.review");
    const [application] = await db
      .select({ id: applications.id })
      .from(applications)
      .where(eq(applications.id, input.applicationId))
      .limit(1);
    if (!application) throw new AppError("Not found.", { code: "NOT_FOUND" });
  } else {
    await requireApplication(db, actor, input.applicationId, "modify");
  }

  const [row] = await db
    .insert(applicationNotes)
    .values({
      applicationId: input.applicationId,
      visibility,
      body,
      authorUserId: actor.userId,
    })
    .returning({ id: applicationNotes.id });

  if (!row) throw new AppError("Note insert returned no row.", { code: "INTERNAL" });
  return row;
}

export interface NoteView {
  readonly id: string;
  readonly visibility: "applicant" | "internal";
  readonly body: string;
  readonly createdAt: Date;
}

export async function listNotes(
  db: Database,
  actor: Actor,
  applicationId: string,
): Promise<readonly NoteView[]> {
  await requireApplication(db, actor, applicationId, "read");
  const rows = await db
    .select()
    .from(applicationNotes)
    .where(
      and(
        eq(applicationNotes.applicationId, applicationId),
        eq(applicationNotes.visibility, "applicant"),
      ),
    )
    .orderBy(desc(applicationNotes.createdAt));
  return rows.map((row) => ({
    id: row.id,
    visibility: row.visibility,
    body: row.body,
    createdAt: row.createdAt,
  }));
}

/** Reviewers see both visibilities; the caller must already hold review rights. */
export async function listNotesForReview(
  db: Database,
  actor: Actor,
  applicationId: string,
): Promise<readonly NoteView[]> {
  await requireReviewer(db, actor, "application.review");
  const rows = await db
    .select()
    .from(applicationNotes)
    .where(eq(applicationNotes.applicationId, applicationId))
    .orderBy(desc(applicationNotes.createdAt));
  return rows.map((row) => ({
    id: row.id,
    visibility: row.visibility,
    body: row.body,
    createdAt: row.createdAt,
  }));
}
