import "server-only";

import { and, eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import type { Database } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import {
  applicationQuestions,
  applicationResponses,
  applicationResponseVersions,
  type ApplicationQuestionType,
} from "@/modules/database/schema";

import { assertApplicantMayEdit, requireApplication } from "./access";

/**
 * Application questions and responses.
 *
 * Questions are recorded by the applicant from the funder's own form; CARAVAN
 * does not import or guess a funder's questions. Each response keeps every
 * version, so an edit is visible rather than overwriting what was written
 * before, and "ready" is a deliberate act by the applicant.
 */

export interface AddQuestionInput {
  readonly applicationId: string;
  readonly prompt: string;
  readonly guidance?: string | null | undefined;
  readonly questionType?: ApplicationQuestionType | undefined;
  readonly required?: boolean | undefined;
  readonly wordLimit?: number | null | undefined;
  readonly characterLimit?: number | null | undefined;
  readonly position?: number | undefined;
}

const MAX_PROMPT = 2000;
const MAX_BODY = 50_000;

export async function addQuestion(
  db: Database,
  actor: Actor,
  input: AddQuestionInput,
): Promise<{ readonly id: string }> {
  const { application } = await requireApplication(
    db,
    actor,
    input.applicationId,
    "modify",
  );
  assertApplicantMayEdit(application);

  const prompt = input.prompt.trim();
  if (prompt === "") throw new AppError("Enter the question.", { code: "BAD_REQUEST" });
  if (prompt.length > MAX_PROMPT) {
    throw new AppError("That question is too long.", { code: "BAD_REQUEST" });
  }
  if (input.wordLimit !== null && input.wordLimit !== undefined && input.wordLimit <= 0) {
    throw new AppError("A word limit must be greater than zero.", {
      code: "BAD_REQUEST",
    });
  }
  if (
    input.characterLimit !== null &&
    input.characterLimit !== undefined &&
    input.characterLimit <= 0
  ) {
    throw new AppError("A character limit must be greater than zero.", {
      code: "BAD_REQUEST",
    });
  }

  const [row] = await db
    .insert(applicationQuestions)
    .values({
      applicationId: input.applicationId,
      prompt,
      guidance: input.guidance?.trim() || null,
      questionType: input.questionType ?? "text",
      required: input.required ?? true,
      wordLimit: input.wordLimit ?? null,
      characterLimit: input.characterLimit ?? null,
      position: input.position ?? 0,
      createdByUserId: actor.userId,
    })
    .returning({ id: applicationQuestions.id });

  if (!row) throw new AppError("Question insert returned no row.", { code: "INTERNAL" });
  return row;
}

export interface SaveResponseInput {
  readonly applicationId: string;
  readonly questionId: string;
  readonly body: string;
  readonly status?: "draft" | "ready" | undefined;
}

export async function saveResponse(
  db: Database,
  actor: Actor,
  input: SaveResponseInput,
): Promise<{ readonly version: number; readonly status: "draft" | "ready" }> {
  const { application } = await requireApplication(
    db,
    actor,
    input.applicationId,
    "modify",
  );
  assertApplicantMayEdit(application);

  const [question] = await db
    .select()
    .from(applicationQuestions)
    .where(
      and(
        eq(applicationQuestions.id, input.questionId),
        eq(applicationQuestions.applicationId, input.applicationId),
      ),
    )
    .limit(1);
  if (!question) throw new AppError("Question not found.", { code: "NOT_FOUND" });

  const body = input.body;
  const status = input.status ?? "draft";
  if (status === "ready" && body.trim() === "") {
    throw new AppError("Write a response before marking it ready.", {
      code: "BAD_REQUEST",
    });
  }
  if (body.length > MAX_BODY) {
    throw new AppError("That response is too long.", { code: "BAD_REQUEST" });
  }
  if (question.characterLimit !== null && body.length > question.characterLimit) {
    throw new AppError(
      `This answer is limited to ${question.characterLimit} characters.`,
      { code: "BAD_REQUEST" },
    );
  }
  if (question.wordLimit !== null) {
    const words = body.trim() === "" ? 0 : body.trim().split(/\s+/).length;
    if (words > question.wordLimit) {
      throw new AppError(`This answer is limited to ${question.wordLimit} words.`, {
        code: "BAD_REQUEST",
      });
    }
  }

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(applicationResponses)
      .where(eq(applicationResponses.questionId, input.questionId))
      .limit(1);

    let version: number;
    let responseId: string;

    if (existing) {
      version = existing.version + 1;
      responseId = existing.id;
      await tx
        .update(applicationResponses)
        .set({
          body,
          status,
          version,
          editedByUserId: actor.userId,
          updatedAt: new Date(),
        })
        .where(eq(applicationResponses.id, existing.id));
    } else {
      version = 1;
      const [created] = await tx
        .insert(applicationResponses)
        .values({
          applicationId: input.applicationId,
          questionId: input.questionId,
          body,
          status,
          version,
          editedByUserId: actor.userId,
        })
        .returning({ id: applicationResponses.id });
      if (!created)
        throw new AppError("Response insert returned no row.", { code: "INTERNAL" });
      responseId = created.id;
    }

    await tx.insert(applicationResponseVersions).values({
      responseId,
      version,
      body,
      status,
      actorUserId: actor.userId,
    });

    await recordAuditEvent(tx, {
      eventType: "application.response_saved",
      entityType: "application",
      entityId: input.applicationId,
      actorType: "user",
      actorUserId: actor.userId,
      metadata: { questionId: input.questionId, version, status },
    });

    return { version, status };
  });
}
