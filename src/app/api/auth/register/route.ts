import { handleJsonAuthRoute } from "@/modules/auth/route-helpers";
import { registerAccount } from "@/modules/auth/service";
import { registerSchema } from "@/modules/auth/validation";
import { getDatabase, type Database } from "@/modules/database/client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const RATE_LIMIT = {
  name: "register",
  limit: 5,
  windowMs: 60 * 60 * 1000,
  globalLimit: 200,
};

export function handleRegister(
  request: Request,
  db: Database = getDatabase(),
): Promise<Response> {
  return handleJsonAuthRoute({
    request,
    rateLimit: RATE_LIMIT,
    schema: registerSchema,
    action: async (input, context) => {
      const outcome = await registerAccount(db, input, context);
      return {
        status: 202,
        data: {
          status: "accepted",
          // Identical wording for new and existing addresses.
          message:
            "If this address can be registered, a verification email is on its way.",
          delivery:
            outcome.status === "existing"
              ? null
              : outcome.delivered
                ? "sent"
                : "unavailable",
        },
      };
    },
  });
}

export const POST = (request: Request): Promise<Response> => handleRegister(request);
