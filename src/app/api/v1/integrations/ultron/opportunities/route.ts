import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getDatabase } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import {
  readPublishedFeed,
  ULTRON_FEED_MAX_PAGE,
} from "@/modules/integrations/ultron/feed";
import { requireUltronCredential } from "@/modules/integrations/ultron/service-credential";

import { enforceRateLimit } from "../../../lib";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function integerParam(url: URL, name: string, fallback: number): number {
  const raw = url.searchParams.get(name);
  if (raw === null) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new AppError(`"${name}" must be a whole number of zero or more.`, {
      code: "BAD_REQUEST",
    });
  }
  return value;
}

/**
 * Read-only feed for the ULTRON command centre.
 *
 * The service credential is checked before anything is read, and the request is
 * rate limited per credential rather than per caller address. Every successful
 * call is audited with the credential id and the scope it was granted, which is
 * the trail the integration agreement asks for.
 */
export async function GET(request: Request): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    const credential = requireUltronCredential(request);
    await enforceRateLimit(request, "integrations.ultron", 60, {
      identity: credential.credentialId,
    });

    const url = new URL(request.url);
    const limit = Math.min(integerParam(url, "limit", 25), ULTRON_FEED_MAX_PAGE);
    const offset = integerParam(url, "offset", 0);
    const countryCode = url.searchParams.get("country")?.toUpperCase() ?? null;

    const db = getDatabase();
    const page = await readPublishedFeed(db, {
      limit: Math.max(limit, 1),
      offset,
      ...(countryCode ? { countryCode } : {}),
    });

    await recordAuditEvent(db, {
      eventType: "integration.ultron.feed_read",
      entityType: "integration",
      entityRef: credential.credentialId,
      actorType: "system",
      result: "success",
      requestId,
      metadata: {
        scope: credential.scope,
        itemCount: page.items.length,
        offset: page.offset,
        country: countryCode,
      },
    });

    return jsonOk({ ...page, scope: credential.scope }, requestId);
  } catch (error) {
    return jsonError(error, requestId);
  }
}
