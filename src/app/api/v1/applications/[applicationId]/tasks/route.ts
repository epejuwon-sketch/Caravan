import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import { createTask, listTasks, setTaskStatus } from "@/modules/applications/tasks";
import { getDatabase } from "@/modules/database/client";

import { enforceRateLimit } from "../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const createSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(4000).nullable().optional(),
  kind: z.enum(["task", "milestone"]).optional(),
  priority: z.enum(["high", "medium", "low"]).optional(),
  dueAt: z.iso.datetime().optional(),
  dueSource: z.enum(["funder", "applicant"]).optional(),
});

const patchSchema = z.object({
  taskId: z.uuid(),
  status: z.enum(["open", "in_progress", "done", "cancelled"]),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ applicationId: string }> },
): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    const actor = await getActor();
    if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
    await enforceRateLimit(request, "application-tasks", 120);
    const { applicationId } = await context.params;
    return jsonOk(
      { tasks: await listTasks(getDatabase(), actor, applicationId) },
      requestId,
    );
  } catch (error) {
    return jsonError(error, requestId);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ applicationId: string }> },
): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    assertJsonRequest(request);
    assertSameOrigin(request);
    const actor = await getActor();
    if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
    await enforceRateLimit(request, "application-tasks", 120);

    const parsed = createSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) {
      throw new AppError("Check the task.", {
        code: "BAD_REQUEST",
        details: { fields: parsed.error.issues },
      });
    }

    const { applicationId } = await context.params;
    const task = await createTask(getDatabase(), actor, {
      applicationId,
      title: parsed.data.title,
      description: parsed.data.description ?? null,
      kind: parsed.data.kind,
      priority: parsed.data.priority,
      dueAt: parsed.data.dueAt ? new Date(parsed.data.dueAt) : null,
      dueSource: parsed.data.dueSource,
    });
    return jsonOk({ task }, requestId);
  } catch (error) {
    return jsonError(error, requestId);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ applicationId: string }> },
): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    assertJsonRequest(request);
    assertSameOrigin(request);
    const actor = await getActor();
    if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
    await enforceRateLimit(request, "application-tasks", 120);

    const parsed = patchSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) {
      throw new AppError("Check the task update.", {
        code: "BAD_REQUEST",
        details: { fields: parsed.error.issues },
      });
    }

    const { applicationId } = await context.params;
    await setTaskStatus(getDatabase(), actor, {
      applicationId,
      taskId: parsed.data.taskId,
      status: parsed.data.status,
    });
    return jsonOk({ updated: true }, requestId);
  } catch (error) {
    return jsonError(error, requestId);
  }
}
