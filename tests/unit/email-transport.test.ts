import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetEnvCache } from "@/modules/config/env";
import { createResendProvider } from "@/modules/email/resend";
import { describeEmailTransport } from "@/modules/email/transport";

const API_KEY = "re_test_key_should_never_leak";

function jsonResponse(
  status: number,
  body: unknown = {},
  headers: Record<string, string> = {},
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

const message = {
  to: "applicant@example.com",
  subject: "Verify your email",
  text: "Follow the link.",
  purpose: "email_verification" as const,
  idempotencyKey: "verify-123",
};

const context = { signal: new AbortController().signal };
const noSleep = async () => {};

beforeEach(() => {
  resetEnvCache();
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetEnvCache();
});

describe("resend adapter", () => {
  it("sends once and returns the provider message id", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { id: "msg_1" }));
    const provider = createResendProvider(
      { apiKey: API_KEY, from: "no-reply@caravan.test" },
      { fetchImpl: fetchImpl as unknown as typeof fetch, sleep: noSleep },
    );

    const result = await provider.send(message, context);

    expect(result).toMatchObject({ delivered: true, messageId: "msg_1", attempts: 1 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const calls = fetchImpl.mock.calls as unknown as [string, RequestInit][];
    const init = calls[0]![1];
    expect((init.headers as Record<string, string>)["idempotency-key"]).toBe(
      "verify-123",
    );
    expect(JSON.parse(String(init.body))).toMatchObject({
      to: ["applicant@example.com"],
      subject: "Verify your email",
    });
  });

  it("retries a transient failure and reports the attempt count", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(503, { message: "unavailable" }))
      .mockResolvedValueOnce(jsonResponse(200, { id: "msg_2" }));
    const provider = createResendProvider(
      { apiKey: API_KEY, from: "no-reply@caravan.test", retryBaseMs: 1 },
      { fetchImpl: fetchImpl as unknown as typeof fetch, sleep: noSleep },
    );

    const result = await provider.send(message, context);

    expect(result).toMatchObject({ delivered: true, messageId: "msg_2", attempts: 2 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("does not retry a permanent refusal", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(422, { message: "invalid from" }));
    const provider = createResendProvider(
      { apiKey: API_KEY, from: "no-reply@caravan.test" },
      { fetchImpl: fetchImpl as unknown as typeof fetch, sleep: noSleep },
    );

    const result = await provider.send(message, context);

    expect(result).toMatchObject({
      delivered: false,
      errorCode: "http_422",
      retryable: false,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("honours a bounded retry-after on a rate limit", async () => {
    const sleeps: number[] = [];
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(429, {}, { "retry-after": "1" }))
      .mockResolvedValueOnce(jsonResponse(200, { id: "msg_3" }));
    const provider = createResendProvider(
      { apiKey: API_KEY, from: "no-reply@caravan.test" },
      {
        fetchImpl: fetchImpl as unknown as typeof fetch,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
        random: () => 1,
      },
    );

    const result = await provider.send(message, context);

    expect(result.delivered).toBe(true);
    expect(sleeps).toEqual([1000]);
  });

  it("treats a timeout as retryable and stops after the attempt budget", async () => {
    const timeout = Object.assign(new Error("timed out"), { name: "TimeoutError" });
    const fetchImpl = vi.fn(async () => {
      throw timeout;
    });
    const provider = createResendProvider(
      { apiKey: API_KEY, from: "no-reply@caravan.test", maxAttempts: 2, retryBaseMs: 1 },
      { fetchImpl: fetchImpl as unknown as typeof fetch, sleep: noSleep },
    );

    const result = await provider.send(message, context);

    expect(result).toMatchObject({ delivered: false, errorCode: "timeout", attempts: 2 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("refuses header injection before any request", async () => {
    const fetchImpl = vi.fn();
    const provider = createResendProvider(
      { apiKey: API_KEY, from: "no-reply@caravan.test" },
      { fetchImpl: fetchImpl as unknown as typeof fetch, sleep: noSleep },
    );

    await expect(
      provider.send(
        { ...message, subject: "Hello\r\nBcc: attacker@example.com" },
        context,
      ),
    ).rejects.toThrow(/header injection/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("never puts the api key in a result or an error", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(401, { message: API_KEY }));
    const provider = createResendProvider(
      { apiKey: API_KEY, from: "no-reply@caravan.test" },
      { fetchImpl: fetchImpl as unknown as typeof fetch, sleep: noSleep },
    );

    const result = await provider.send(message, context);

    expect(JSON.stringify(result)).not.toContain(API_KEY);
    expect(result.errorCode).toBe("http_401");
  });
});

describe("email transport resolution", () => {
  it("is not configured by default", () => {
    vi.stubEnv("EMAIL_PROVIDER", "none");
    vi.stubEnv("AUTH_EMAIL_TRANSPORT", "none");
    expect(describeEmailTransport().state).toBe("not_configured");
  });

  it("reports an incomplete resend configuration instead of pretending", () => {
    vi.stubEnv("EMAIL_PROVIDER", "resend");
    vi.stubEnv("RESEND_API_KEY", "");
    vi.stubEnv("EMAIL_FROM", "");
    const status = describeEmailTransport();
    expect(status.state).toBe("incomplete");
    expect(status.missing).toEqual(["RESEND_API_KEY", "EMAIL_FROM"]);
  });

  it("resolves a complete resend configuration as a provider", () => {
    vi.stubEnv("EMAIL_PROVIDER", "resend");
    vi.stubEnv("RESEND_API_KEY", API_KEY);
    vi.stubEnv("EMAIL_FROM", "no-reply@caravan.test");
    expect(describeEmailTransport()).toMatchObject({
      state: "provider",
      provider: "resend",
    });
  });

  it("refuses smtp, which has no adapter in this build", () => {
    vi.stubEnv("EMAIL_PROVIDER", "smtp");
    vi.stubEnv("SMTP_URL", "smtp://user:pass@mail.test:587");
    expect(describeEmailTransport().state).toBe("incomplete");
  });

  it("keeps the development outbox out of production", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("EMAIL_PROVIDER", "console");
    expect(describeEmailTransport().state).toBe("incomplete");
  });
});
