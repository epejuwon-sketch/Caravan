import { handleJsonAuthRoute } from "@/modules/auth/route-helpers";
import { resendVerificationEmail } from "@/modules/auth/service";
import { resendVerificationSchema } from "@/modules/auth/validation";
import { getDatabase, type Database } from "@/modules/database/client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const RATE_LIMIT = {
  name: "resend",
  limit: 3,
  windowMs: 60 * 60 * 1000,
  globalLimit: 100,
};

export function handleResendVerification(
  request: Request,
  db: Database = getDatabase(),
): Promise<Response> {
  return handleJsonAuthRoute({
    request,
    rateLimit: RATE_LIMIT,
    schema: resendVerificationSchema,
    action: async (input, context) => {
      await resendVerificationEmail(db, input.email, context);
      return {
        status: 202,
        data: {
          status: "accepted",
          message:
            "If an unverified account exists for this address, a new link is on its way.",
        },
      };
    },
  });
}

export const POST = (request: Request): Promise<Response> =>
  handleResendVerification(request);
