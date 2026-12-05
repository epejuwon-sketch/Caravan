import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { resetEnvCache } from "@/modules/config/env";
import { getDatabase } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import { emailDeliveries } from "@/modules/database/schema";
import type { EmailProviderAdapter } from "@/modules/email/contract";
import {
  deliverEmail,
  describeEmailTransport,
  hashRecipient,
  recordDelivery,
} from "@/modules/email/transport";

import { truncateRegistry } from "./registry-helpers";

beforeAll(async () => {
  await runMigrations(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
  await getDatabase().delete(emailDeliveries);
  delete process.env.EMAIL_PROVIDER;
  delete process.env.RESEND_API_KEY;
  delete process.env.EMAIL_FROM;
  delete process.env.AUTH_EMAIL_TRANSPORT;
  resetEnvCache();
});

afterEach(() => {
  delete process.env.EMAIL_PROVIDER;
  delete process.env.RESEND_API_KEY;
  delete process.env.EMAIL_FROM;
  delete process.env.AUTH_EMAIL_TRANSPORT;
  vi.unstubAllEnvs();
  resetEnvCache();
});

const message = {
  to: "applicant@example.com",
  subject: "Verify your email",
  text: "Follow the link.",
  purpose: "email_verification" as const,
};

describe("delivery recording", () => {
  it("stores a digest of the recipient, never the address or the body", async () => {
    await recordDelivery(getDatabase(), {
      purpose: "email_verification",
      to: "Applicant@Example.com",
      provider: "resend",
      result: { delivered: true, messageId: "msg_1", retryable: false, attempts: 1 },
    });

    const [row] = await getDatabase().select().from(emailDeliveries);
    expect(row).toBeTruthy();
    expect(row?.status).toBe("sent");
    expect(row?.recipientHash).toBe(hashRecipient("applicant@example.com"));
    expect(JSON.stringify(row)).not.toContain("applicant@example.com");
    expect(JSON.stringify(row)).not.toContain("Follow the link");
  });

  it("records a failure with a short error code", async () => {
    await recordDelivery(getDatabase(), {
      purpose: "password_reset",
      to: "applicant@example.com",
      provider: "resend",
      result: { delivered: false, errorCode: "http_422", retryable: false, attempts: 1 },
    });

    const [row] = await getDatabase().select().from(emailDeliveries);
    expect(row).toMatchObject({ status: "failed", errorCode: "http_422" });
  });

  it("delivers through an injected adapter and records the outcome", async () => {
    process.env.EMAIL_PROVIDER = "resend";
    process.env.RESEND_API_KEY = "re_test";
    process.env.EMAIL_FROM = "no-reply@caravan.test";
    resetEnvCache();
    expect(describeEmailTransport().state).toBe("provider");

    const adapter: EmailProviderAdapter = {
      name: "resend",
      send: async () => ({
        delivered: true,
        messageId: "msg_9",
        retryable: false,
        attempts: 1,
      }),
    };

    const outcome = await deliverEmail(message, { db: getDatabase(), adapter });

    expect(outcome).toMatchObject({
      delivered: true,
      transport: "provider",
      provider: "resend",
    });
    const rows = await getDatabase()
      .select()
      .from(emailDeliveries)
      .where(eq(emailDeliveries.purpose, "email_verification"));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.providerMessageId).toBe("msg_9");
  });

  it("refuses to deliver when the transport is not configured", async () => {
    const adapter: EmailProviderAdapter = {
      name: "resend",
      send: async () => {
        throw new Error("must not be called");
      },
    };
    const outcome = await deliverEmail(message, { db: getDatabase(), adapter });
    expect(outcome.delivered).toBe(false);
    expect(outcome.transport).toBe("not_configured");
    expect(await getDatabase().select().from(emailDeliveries)).toHaveLength(0);
  });
});
