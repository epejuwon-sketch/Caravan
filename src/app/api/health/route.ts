import { jsonOk } from "@/lib/api-response";
import { resolveRequestId } from "@/lib/request-id";
import { getLiveness } from "@/modules/health/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Liveness only: the process is running and can answer HTTP. It deliberately
 * does not touch the database, so a dependency outage does not restart a
 * healthy process. Use /api/health/ready for dependency readiness.
 */
export async function GET(request: Request): Promise<Response> {
  const requestId = resolveRequestId(request);
  return jsonOk(getLiveness(), requestId, {
    headers: { "x-request-id": requestId },
  });
}
