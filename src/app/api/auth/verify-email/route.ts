import { handleJsonAuthRoute } from "@/modules/auth/route-helpers";
import { verifyEmailToken } from "@/modules/auth/service";
import { verifyEmailSchema } from "@/modules/auth/validation";
import { getDatabase, type Database } from "@/modules/database/client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const RATE_LIMIT = {
  name: "verify-email",
  limit: 20,
  windowMs: 15 * 60 * 1000,
  globalLimit: 400,
};

export function handleVerifyEmail(
  request: Request,
  db: Database = getDatabase(),
): Promise<Response> {
  return handleJsonAuthRoute({
    request,
    rateLimit: RATE_LIMIT,
    schema: verifyEmailSchema,
    invalidMessage: "This verification link is invalid or has expired.",
    action: async (input, context) => {
      await verifyEmailToken(db, input.token, context);
      return { status: 200, data: { status: "verified" } };
    },
  });
}

export const POST = (request: Request): Promise<Response> => handleVerifyEmail(request);
