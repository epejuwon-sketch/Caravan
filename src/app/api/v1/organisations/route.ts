import { z } from "zod";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getActor, type Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import { listAccessibleOrganisations } from "@/modules/authz/organisation";
import { getDatabase, type Database } from "@/modules/database/client";
import {
  createOrganisationForActor,
  listOrganisationTypes,
} from "@/modules/organisations/service";

import { enforceRateLimit } from "../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface OrganisationsRouteDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

const defaultDeps: OrganisationsRouteDeps = { actor: getActor, db: getDatabase };

const createSchema = z.object({
  legalName: z.string().min(1).max(200),
  displayName: z.string().min(1).max(200).optional(),
  organisationTypeSlug: z.string().min(1).max(40),
  countryCode: z.string().length(2),
  regionId: z.uuid().nullish(),
  cityId: z.uuid().nullish(),
  websiteUrl: z.string().max(2000).nullish(),
  sectorSlug: z.string().max(40).nullish(),
  sizeCategory: z.enum(["micro", "small", "medium", "large"]).nullish(),
  description: z.string().max(4000).nullish(),
  registrationStatus: z
    .enum(["unknown", "unregistered", "pending", "registered", "verified"])
    .optional(),
  registrationIdentifier: z.string().max(120).nullish(),
});

export function createOrganisationsRoute(deps: OrganisationsRouteDeps = defaultDeps) {
  async function GET(request: Request): Promise<Response> {
    const requestId = resolveRequestId(request);
    try {
      const actor = await deps.actor();
      if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
      await enforceRateLimit(request, "organisations-read", 120);
      const [organisations, types] = await Promise.all([
        listAccessibleOrganisations(deps.db(), actor),
        listOrganisationTypes(deps.db()),
      ]);
      return jsonOk({ organisations, types }, requestId);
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
      await enforceRateLimit(request, "organisations-write", 10);

      const parsed = createSchema.safeParse(await readJsonBody(request));
      if (!parsed.success) {
        throw new AppError("Check the organisation details.", {
          code: "BAD_REQUEST",
          details: { fields: parsed.error.issues },
        });
      }
      const organisation = await createOrganisationForActor(
        deps.db(),
        actor,
        parsed.data,
      );
      return jsonOk({ organisation }, requestId, { status: 201 });
    } catch (error) {
      return jsonError(error, requestId);
    }
  }

  return { GET, POST };
}

const route = createOrganisationsRoute();
export const GET = (request: Request): Promise<Response> => route.GET(request);
export const POST = (request: Request): Promise<Response> => route.POST(request);
