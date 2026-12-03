import { NextResponse } from "next/server";

import { jsonError } from "@/lib/api-response";
import { resolveRequestId } from "@/lib/request-id";
import { getReadiness, readinessHttpStatus } from "@/modules/health/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Dependency readiness. Returns 200 only when every check needed for this
 * build's current capabilities is READY; otherwise 503. Optional subsystems
 * that are intentionally absent are reported as NOT_CONFIGURED in the body,
 * so a 200 never implies they exist.
 */
export async function GET(request: Request): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    const report = await getReadiness();
    return NextResponse.json(
      { ok: report.status === "READY", data: report, requestId },
      {
        status: readinessHttpStatus(report.status),
        headers: {
          "cache-control": "no-store",
          "x-request-id": requestId,
        },
      },
    );
  } catch (error) {
    return jsonError(error, requestId, { headers: { "x-request-id": requestId } });
  }
}
