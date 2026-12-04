import { z } from "zod";

import { enforceRateLimit } from "@/app/api/v1/lib";
import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import type { Actor } from "@/modules/auth/actor";
import { assertJsonRequest, assertSameOrigin, readJsonBody } from "@/modules/auth/http";
import type { Database } from "@/modules/database/client";

const codeBody = z.object({ code: z.string().trim().min(6).max(32) });

export interface MfaActionDeps {
  readonly actor: () => Promise<Actor | null>;
  readonly db: () => Database;
}

export function createMfaActionRoute(
  deps: MfaActionDeps,
  action: (db: Database, actor: Actor, code: string) => Promise<unknown>,
) {
  return {
    async POST(request: Request): Promise<Response> {
      const requestId = resolveRequestId(request);
      try {
        assertSameOrigin(request);
        assertJsonRequest(request);
        const actor = await deps.actor();
        if (!actor) throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
        await enforceRateLimit(request, "mfa-verify", 10, { identity: actor.userId });
        const parsed = codeBody.safeParse(await readJsonBody(request));
        if (!parsed.success) {
          throw new AppError("Enter the 6-digit code from your authenticator app.", {
            code: "BAD_REQUEST",
          });
        }
        return jsonOk(await action(deps.db(), actor, parsed.data.code), requestId);
      } catch (error) {
        return jsonError(error, requestId);
      }
    },
  };
}
