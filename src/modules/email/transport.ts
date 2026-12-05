import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { getEnv, isProduction } from "@/modules/config/env";
import type { Database } from "@/modules/database/client";
import { emailDeliveries } from "@/modules/database/schema";

import {
  assertHeaderSafe,
  type EmailProviderAdapter,
  type EmailPurpose,
  type OutboundEmail,
  type ProviderSendResult,
} from "./contract";
import { createResendProvider } from "./resend";

/**
 * Transport resolution.
 *
 * `EMAIL_PROVIDER` is the single switch. Readiness and delivery read it through
 * this module, so the report can never claim email is ready while the sender
 * has no adapter. `AUTH_EMAIL_TRANSPORT=outbox` remains a development alias for
 * the local outbox and is refused in production.
 */

export type EmailTransportState = "not_configured" | "incomplete" | "outbox" | "provider";

export interface EmailTransportStatus {
  readonly state: EmailTransportState;
  readonly provider: string;
  readonly detail: string;
  readonly missing: readonly string[];
}

export function describeEmailTransport(): EmailTransportStatus {
  const provider = getEnv("EMAIL_PROVIDER") ?? "none";

  if (provider === "resend") {
    const missing: string[] = [];
    if (!getEnv("RESEND_API_KEY")) missing.push("RESEND_API_KEY");
    if (!getEnv("EMAIL_FROM")) missing.push("EMAIL_FROM");
    if (missing.length > 0) {
      return {
        state: "incomplete",
        provider,
        missing,
        detail: `EMAIL_PROVIDER=resend requires ${missing.join(" and ")}.`,
      };
    }
    return {
      state: "provider",
      provider,
      missing: [],
      detail: "Resend adapter is configured. Delivery is recorded per attempt.",
    };
  }

  if (provider === "smtp") {
    return {
      state: "incomplete",
      provider,
      missing: ["EMAIL_PROVIDER"],
      detail:
        "EMAIL_PROVIDER=smtp has no adapter in this build. Use resend, or none until one exists.",
    };
  }

  if (provider === "console") {
    if (isProduction()) {
      return {
        state: "incomplete",
        provider,
        missing: [],
        detail:
          "EMAIL_PROVIDER=console writes to a local directory and is refused in production.",
      };
    }
    return {
      state: "outbox",
      provider,
      missing: [],
      detail: "Messages are written to the development outbox; nothing leaves the host.",
    };
  }

  if (
    provider === "none" &&
    getEnv("AUTH_EMAIL_TRANSPORT") === "outbox" &&
    !isProduction()
  ) {
    return {
      state: "outbox",
      provider: "outbox",
      missing: [],
      detail: "Messages are written to the development outbox; nothing leaves the host.",
    };
  }

  return {
    state: "not_configured",
    provider: provider === "none" ? "none" : provider,
    missing: [],
    detail:
      "No transactional email transport is configured, so account registration and password reset are refused.",
  };
}

function buildProvider(): EmailProviderAdapter | null {
  const status = describeEmailTransport();
  if (status.state !== "provider") return null;
  return createResendProvider({
    apiKey: getEnv("RESEND_API_KEY") ?? "",
    from: getEnv("EMAIL_FROM") ?? "",
    timeoutMs: Number(getEnv("EMAIL_TIMEOUT_MS") ?? "10000"),
    maxAttempts: Number(getEnv("EMAIL_MAX_ATTEMPTS") ?? "3"),
    retryBaseMs: Number(getEnv("EMAIL_RETRY_BASE_MS") ?? "250"),
  });
}

export function hashRecipient(address: string): string {
  return createHash("sha256").update(address.trim().toLowerCase()).digest("hex");
}

export interface DeliveryRecordInput {
  readonly purpose: EmailPurpose;
  readonly to: string;
  readonly provider: string;
  readonly result: ProviderSendResult;
}

/**
 * Best-effort delivery record. A logging failure must not turn a delivered
 * message into a reported failure, and a failed record must never be retried
 * by resending the email.
 */
export async function recordDelivery(
  db: Database,
  input: DeliveryRecordInput,
): Promise<void> {
  const { result } = input;
  try {
    await db.insert(emailDeliveries).values({
      purpose: input.purpose,
      recipientHash: hashRecipient(input.to),
      provider: input.provider,
      status: result.delivered ? "sent" : "failed",
      errorCode: result.delivered ? null : (result.errorCode ?? "unknown"),
      attempts: result.attempts,
      providerMessageId: result.messageId ?? null,
    });
  } catch {
    // Swallowed on purpose: the delivery outcome is already known and is
    // returned to the caller. The readiness report exposes a missing table.
  }
}

async function writeToOutbox(message: OutboundEmail): Promise<void> {
  const directory = path.resolve(
    /*turbopackIgnore: true*/ process.cwd(),
    getEnv("AUTH_MAIL_OUTBOX_DIR") ?? ".dev-mail",
  );
  await mkdir(directory, { recursive: true });
  const file = path.join(directory, `${Date.now()}-${randomUUID()}.json`);
  await writeFile(
    file,
    JSON.stringify(
      {
        to: message.to,
        subject: message.subject,
        text: message.text,
        purpose: message.purpose,
        createdAt: new Date().toISOString(),
      },
      null,
      2,
    ),
    { encoding: "utf8", mode: 0o600 },
  );
}

export interface DeliveryOutcome {
  readonly delivered: boolean;
  readonly transport: EmailTransportState;
  readonly provider: string;
  readonly errorCode?: string | undefined;
  readonly attempts: number;
}

export interface DeliverOptions {
  readonly db?: Database | undefined;
  readonly idempotencyKey?: string | undefined;
  /** Tests inject an adapter; production always resolves from configuration. */
  readonly adapter?: EmailProviderAdapter | undefined;
}

export async function deliverEmail(
  message: Omit<OutboundEmail, "idempotencyKey"> & { idempotencyKey?: string },
  options: DeliverOptions = {},
): Promise<DeliveryOutcome> {
  const status = describeEmailTransport();
  const idempotencyKey = options.idempotencyKey ?? randomUUID();
  const outbound: OutboundEmail = { ...message, idempotencyKey };
  assertHeaderSafe(outbound);

  if (status.state === "not_configured" || status.state === "incomplete") {
    return {
      delivered: false,
      transport: status.state,
      provider: status.provider,
      attempts: 0,
    };
  }

  if (status.state === "outbox") {
    await writeToOutbox(outbound);
    return {
      delivered: true,
      transport: status.state,
      provider: status.provider,
      attempts: 1,
    };
  }

  const adapter = options.adapter ?? buildProvider();
  if (!adapter) {
    return {
      delivered: false,
      transport: "incomplete",
      provider: status.provider,
      attempts: 0,
    };
  }

  const result = await adapter.send(outbound, {
    signal: AbortSignal.timeout(Number(getEnv("EMAIL_TIMEOUT_MS") ?? "10000") * 4),
  });

  if (options.db) {
    await recordDelivery(options.db, {
      purpose: outbound.purpose,
      to: outbound.to,
      provider: adapter.name,
      result,
    });
  }

  return {
    delivered: result.delivered,
    transport: "provider",
    provider: adapter.name,
    errorCode: result.errorCode,
    attempts: result.attempts,
  };
}
