import { jsonError } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { resolveRequestId } from "@/lib/request-id";
import { getAuthHandlers } from "@/modules/auth/handlers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function handle(request: Request): Promise<Response> {
  const requestId = resolveRequestId(request);
  try {
    const handlers = await getAuthHandlers();
    if (!handlers) {
      return jsonError(
        new AppError("Authentication is not configured in this build.", {
          code: "NOT_CONFIGURED",
          expose: true,
          details: {
            reason:
              "The Auth.js boundary is prepared, but providers and the account model arrive in the identity stage.",
          },
        }),
        requestId,
      );
    }
    return request.method === "POST"
      ? await handlers.POST(request)
      : await handlers.GET(request);
  } catch (error) {
    return jsonError(error, requestId);
  }
}

export { handle as GET, handle as POST };
