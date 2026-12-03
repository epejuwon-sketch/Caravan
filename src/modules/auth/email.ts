import "server-only";

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { getEnv, isProduction } from "@/modules/config/env";

/**
 * Authentication email transport.
 *
 * Production delivery is not implemented: no provider contract or credentials
 * exist. `outbox` writes the message to a local directory for development and
 * browser tests, is refused in production, and is never enabled by default.
 * Registration refuses to run when no transport is usable, so the platform
 * cannot silently create accounts nobody can verify.
 */

export type EmailTransportState = "not_configured" | "outbox";

export interface EmailMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

export interface EmailResult {
  readonly delivered: boolean;
  readonly transport: EmailTransportState;
}

export function getEmailTransportState(): EmailTransportState {
  const transport = getEnv("AUTH_EMAIL_TRANSPORT") ?? "none";
  if (transport === "outbox" && !isProduction()) return "outbox";
  return "not_configured";
}

export function isAuthEmailConfigured(): boolean {
  return getEmailTransportState() !== "not_configured";
}

async function writeToOutbox(message: EmailMessage): Promise<void> {
  const directory = path.resolve(
    /*turbopackIgnore: true*/ process.cwd(),
    getEnv("AUTH_MAIL_OUTBOX_DIR") ?? ".dev-mail",
  );
  await mkdir(directory, { recursive: true });
  const file = path.join(directory, `${Date.now()}-${crypto.randomUUID()}.json`);
  await writeFile(
    file,
    JSON.stringify(
      {
        to: message.to,
        subject: message.subject,
        text: message.text,
        createdAt: new Date().toISOString(),
      },
      null,
      2,
    ),
    { encoding: "utf8", mode: 0o600 },
  );
}

/**
 * Sends an authentication message. Throws only on transport failure; callers
 * must not treat a thrown error as "the account does not exist".
 */
export async function sendAuthEmail(message: EmailMessage): Promise<EmailResult> {
  const transport = getEmailTransportState();
  if (transport === "not_configured") {
    return { delivered: false, transport };
  }
  if (/[\r\n]/.test(message.to) || /[\r\n]/.test(message.subject)) {
    throw new Error("Refusing to send a message with header injection characters.");
  }
  await writeToOutbox(message);
  return { delivered: true, transport };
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
