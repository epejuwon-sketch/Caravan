import "server-only";

import type { Database } from "@/modules/database/client";
import type { EmailPurpose } from "@/modules/email/contract";
import {
  deliverEmail,
  describeEmailTransport,
  type EmailTransportState,
} from "@/modules/email/transport";

/**
 * Authentication email.
 *
 * Message builders stay here; delivery, provider selection and the delivery
 * record live in `src/modules/email`. Registration and password reset refuse to
 * run when no transport is usable, so the platform cannot create accounts
 * nobody can verify, and a send failure is returned as `delivered: false`
 * rather than reported as success.
 */

export type { EmailTransportState };

export interface EmailMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

export interface EmailResult {
  readonly delivered: boolean;
  readonly transport: EmailTransportState;
  readonly errorCode?: string | undefined;
}

export function getEmailTransportState(): EmailTransportState {
  return describeEmailTransport().state;
}

export function isAuthEmailConfigured(): boolean {
  const state = getEmailTransportState();
  return state === "outbox" || state === "provider";
}

export interface SendOptions {
  readonly db?: Database | undefined;
  readonly purpose?: EmailPurpose | undefined;
  readonly idempotencyKey?: string | undefined;
}

/**
 * Sends an authentication message. Throws only on header injection; a provider
 * refusal or timeout is returned as `delivered: false`, so callers must not
 * treat a thrown error as "the account does not exist".
 */
export async function sendAuthEmail(
  message: EmailMessage,
  options: SendOptions = {},
): Promise<EmailResult> {
  const result = await deliverEmail(
    {
      to: message.to,
      subject: message.subject,
      text: message.text,
      purpose: options.purpose ?? "security_notice",
      ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
    },
    { db: options.db },
  );
  return {
    delivered: result.delivered,
    transport: result.transport,
    errorCode: result.errorCode,
  };
}

export function verificationMessage(appUrl: string, token: string): EmailMessage {
  const link = `${appUrl.replace(/\/$/, "")}/verify-email?token=${encodeURIComponent(token)}`;
  return {
    to: "",
    subject: "Verify your CARAVAN email address",
    text:
      "Confirm your email address to finish creating your CARAVAN account.\n\n" +
      `${link}\n\n` +
      "The link expires in 24 hours and works once. If you did not create an account, ignore this message.",
  };
}

export function passwordResetMessage(appUrl: string, token: string): EmailMessage {
  const link = `${appUrl.replace(/\/$/, "")}/reset-password?token=${encodeURIComponent(token)}`;
  return {
    to: "",
    subject: "Reset your CARAVAN password",
    text:
      "Use this link to choose a new password.\n\n" +
      `${link}\n\n` +
      "The link expires in one hour and works once. If you did not request a reset, ignore this message; your password is unchanged.",
  };
}
