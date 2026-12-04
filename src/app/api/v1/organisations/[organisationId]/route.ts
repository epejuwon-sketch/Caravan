import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import { getDatabase, type Database } from "@/modules/database/client";
import {
  getOrganisationOverview,
  updateOrganisationProfile,
} from "@/modules/organisations/service";

import { enforceRateLimit } from "../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface OrganisationRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: OrganisationRouteDeps = { actor: getActor, db: getDatabase };

const updateSchema = z
  .object({
    legalName: z.string().min(1).max(200).optional(),
    displayName: z.string().min(1).max(200).optional(),
    organisationTypeSlug: z.string().min(1).max(40).optional(),
    countryCode: z.string().length(2).optional(),
    websiteUrl: z.string().max(2000).nullish(),
    sectorSlug: z.string().max(40).nullish(),
    sizeCategory: z.enum(["micro", "small", "medium", "large"]).nullish(),
    description: z.string().max(4000).nullish(),
    registrationStatus: z
      .enum(["unknown", "unregistered", "pending", "registered", "verified"])
      .optional(),
    registrationIdentifier: z.string().max(120).nullish(),
  })
  .strict();

export function createOrganisationRoute(deps: OrganisationRouteDeps = defaultDeps) {
  async function GET(
    request: Request,
    context: { params: Promise<{ organisationId: string }> },
  ): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "organisation-read", 120);
      const { organisationId } = await context.params;
      const overview = await getOrganisationOverview(deps.db(), actor, organisationId);
      return jsonOk({ overview }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  async function PATCH(
    request: Request,
    context: { params: Promise<{ organisationId: string }> },
  ): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      assertJsonRequest(request);
      assertSameOrigin(request);
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "organisation-write", 30);

      const parsed = updateSchema.safeParse(await readJsonBody(request));
      if (!parsed.success) {
        throw new AppError("Check the organisation details.", {
          code: "BAD_REQUEST",
          details: { fields: parsed.error.issues },
        });
      }
      const { organisationId } = await context.params;
      const organisation = await updateOrganisationProfile(
        deps.db(),
        actor,
        organisationId,
        parsed.data,
      );
      return jsonOk({ organisation }, requestId);
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { GET, PATCH };
}

const route = createOrganisationRoute();
export const GET = (
  request: Request,
  context: { params: Promise<{ organisationId: string }> },
): Promise<Response> => route.GET(request, context);
export const PATCH = (
  request: Request,
  context: { params: Promise<{ organisationId: string }> },
): Promise<Response> => route.PATCH(request, context);
