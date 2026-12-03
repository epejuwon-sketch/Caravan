import { handleJsonAuthRoute } from "@/modules/auth/route-helpers";
import { resetPasswordWithToken } from "@/modules/auth/service";
import { resetPasswordSchema } from "@/modules/auth/validation";
import { getDatabase, type Database } from "@/modules/database/client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const RATE_LIMIT = {
  name: "reset",
  limit: 5,
  windowMs: 60 * 60 * 1000,
  globalLimit: 150,
};

export function handleResetPassword(
  request: Request,
  db: Database = getDatabase(),
): Promise<Response> {
  return handleJsonAuthRoute({
    request,
    rateLimit: RATE_LIMIT,
    schema: resetPasswordSchema,
    invalidMessage: "This reset link is invalid or has expired.",
    action: async (input, context) => {
      await resetPasswordWithToken(db, input.token, input.password, context);
      return { status: 200, data: { status: "password_reset" } };
    },
  });
}

export const POST = (request: Request): Promise<Response> => handleResetPassword(request);
