import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import {
  listUsageEvents,
  recordUsageEvent,
  usageSummary,
} from "@/modules/commercial/usage";
import { getDatabase, type Database } from "@/modules/database/client";
import { usageFeature } from "@/modules/database/schema";

import { enforceRateLimit } from "../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface UsageRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: UsageRouteDeps = { actor: getActor, db: getDatabase };

const recordSchema = z.object({
  feature: z.enum(usageFeature.enumValues),
  quantity: z.number().int().positive().max(1000).optional(),
  idempotencyKey: z.string().min(8).max(200),
  resourceType: z.string().max(60).optional(),
  resourceId: z.uuid().optional(),
  organisationId: z.uuid().optional(),
});

export function createUsageRoute(deps: UsageRouteDeps = defaultDeps) {
  async function GET(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "usage-read", 120);
      const organisationId =
        new URL(request.url).searchParams.get("organisationId") ?? undefined;

      const db = deps.db();
      const [summary, events] = await Promise.all([
        usageSummary(db, actor, { organisationId }),
        listUsageEvents(db, actor, { organisationId, limit: 50 }),
      ]);
      return jsonOk(
        {
          access: summary.access,
          rows: summary.rows,
          events: events.map((event) => ({
            id: event.id,
            feature: event.feature,
            quantity: event.quantity,
            occurredAt: event.occurredAt.toISOString(),
          })),
        },
        requestId,
      );
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  async function POST(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertJsonRequest(request);
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "usage-write", 60);

      const parsed = recordSchema.safeParse(await readJsonBody(request));
      if (!parsed.success) {
        throw new AppError("Check the usage event.", {
          code: "BAD_REQUEST",
          details: { fields: parsed.error.issues },
        });
      }
      const result = await recordUsageEvent(deps.db(), actor, {
        feature: parsed.data.feature,
        ...(parsed.data.quantity === undefined ? {} : { quantity: parsed.data.quantity }),
        idempotencyKey: parsed.data.idempotencyKey,
        ...(parsed.data.resourceType === undefined
          ? {}
          : { resourceType: parsed.data.resourceType }),
        ...(parsed.data.resourceId === undefined
          ? {}
          : { resourceId: parsed.data.resourceId }),
        ...(parsed.data.organisationId === undefined
          ? {}
          : { organisationId: parsed.data.organisationId }),
      });
      return jsonOk(
        {
          duplicate: result.duplicate,
          event: {
            id: result.event.id,
            feature: result.event.feature,
            quantity: result.event.quantity,
            occurredAt: result.event.occurredAt.toISOString(),
          },
        },
        requestId,
      );
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { GET, POST };
}

const route = createUsageRoute();
export const GET = (request: Request): Promise<Response> => route.GET(request);
export const POST = (request: Request): Promise<Response> => route.POST(request);
