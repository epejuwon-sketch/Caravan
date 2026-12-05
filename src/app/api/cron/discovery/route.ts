import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getDatabase } from "@/modules/database/client";
import { runDueDiscoverySources } from "@/modules/discovery/services/discovery-service";
import { requireSchedulerCredential } from "@/modules/discovery/scheduling/trigger";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * The scheduler's entry point.
 *
 * A platform cron (or any scheduler that can send a bearer token) calls this
 * once a day. It is the only route that starts a run without a signed-in user,
 * so it answers only to its own credential and never falls back to an open
 * endpoint: an unset secret returns 503, not a run.
 *
 * It runs the same path as a reviewer's manual run — governance-approved
 * sources only, one live run per source, drafts and never publications — and
 * reports what it did. GET is what most cron services send; POST is accepted
 * for schedulers that prefer it.
 */
async function runScheduledPass(request: Request): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    requireSchedulerCredential(request);

    const url = new URL(request.url);
    const limitParam = Number(url.searchParams.get("limit") ?? "5");
    const limit = Number.isFinite(limitParam)
      ? Math.min(Math.max(Math.trunc(limitParam), 1), 20)
      : 5;

    const summary = await runDueDiscoverySources({ limit, requestId });
    return jsonOk(
      {
        due: summary.attempted,
        started: summary.results.length,
        skipped: summary.skipped,
        failures: summary.failures,
        reapedRuns: summary.reapedRuns,
        runs: summary.results.map((result) => ({
          sourceId: result.run.sourceId,
          runId: result.run.id,
          status: result.status,
          counts: result.counts,
        })),
      },
      requestId,
    );
  } catch (error) {
    return jsonError(
      error instanceof AppError
        ? error
        : new AppError("The scheduled discovery pass did not complete.", {
            code: "INTERNAL",
            cause: error,
          }),
      requestId,
    );
  }
}

export const GET = runScheduledPass;
export const POST = runScheduledPass;

export async function HEAD(request: Request): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    requireSchedulerCredential(request);
    // A scheduler that probes before running gets an answer that says only
    // whether the credential was accepted, and starts nothing.
    await getDatabase();
    return jsonOk({ ready: true }, requestId);
  } catch (error) {
    return jsonError(error, requestId);
  }
}
