import { CONTACT_DELIVERY } from "@/content/site";
import { jsonError } from "@/lib/api-response";
import { AppError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { checkRateLimit, clientKey, rateLimitHeaders } from "@/lib/rate-limit";
import { resolveRequestId } from "@/lib/request-id";
import { contactSchema, fieldErrorsOf } from "@/modules/contact/schema";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const log = createLogger({ module: "contact" });

const MAX_BODY_BYTES = 16 * 1024;
const RATE_LIMIT = { limit: 5, windowMs: 10 * 60 * 1000 } as const;

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;

  try {
    return new URL(origin).host === request.headers.get("host");
  } catch {
    return false;
  }
}

/**
 * Contact submission endpoint.
 *
 * Validation, rate limiting and abuse controls are real. Delivery is not
 * implemented, so a valid message returns 503 with an explicit "nothing was
 * sent or stored" message instead of a fabricated success.
 */
export async function POST(request: Request): Promise<Response> {
  const requestId = resolveRequestId(request);

  try {
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().startsWith("application/json")) {
      throw new AppError("Submit this form as JSON.", { code: "BAD_REQUEST" });
    }

    if (!sameOrigin(request)) {
      throw new AppError("Cross-origin submissions are not accepted.", {
        code: "FORBIDDEN",
      });
    }

    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) {
      throw new AppError("The message is too large to process.", {
        code: "BAD_REQUEST",
        status: 413,
      });
    }

    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      throw new AppError("The request body is not valid JSON.", { code: "BAD_REQUEST" });
    }

    const limit = await checkRateLimit({
      key: `contact:${clientKey(request)}`,
      limit: RATE_LIMIT.limit,
      windowMs: RATE_LIMIT.windowMs,
    });
    const limitHeaders = rateLimitHeaders(limit);

    if (!limit.allowed) {
      return jsonError(
        new AppError("Too many messages from this address. Try again later.", {
          code: "RATE_LIMITED",
          details: { retryAfterSeconds: limit.retryAfterSeconds },
        }),
        requestId,
        { headers: limitHeaders },
      );
    }

    const parsed = contactSchema.safeParse(payload);
    if (!parsed.success) {
      return jsonError(
        new AppError("Check the highlighted fields and try again.", {
          code: "BAD_REQUEST",
          details: { fields: fieldErrorsOf(parsed.error) },
        }),
        requestId,
        { headers: limitHeaders },
      );
    }

    if (parsed.data.company) {
      throw new AppError("Request rejected.", { code: "BAD_REQUEST" });
    }

    // Deliberately excludes the message body and email address from logs.
    log.info("Contact message validated", {
      requestId,
      subject: parsed.data.subject,
    });

    return jsonError(
      new AppError(
        "Message delivery is not configured in this build. Nothing was sent or stored.",
        { code: "NOT_CONFIGURED" },
      ),
      requestId,
      { headers: limitHeaders },
    );
  } catch (error) {
    return jsonError(error, requestId);
  }
}

export function GET(): Response {
  return new Response(
    JSON.stringify({
      ok: false,
      error: {
        code: "METHOD_NOT_ALLOWED",
        message: "Use POST to submit the contact form.",
        deliveryAvailable: CONTACT_DELIVERY.available,
      },
    }),
    {
      status: 405,
      headers: { "content-type": "application/json", allow: "POST" },
    },
  );
}
