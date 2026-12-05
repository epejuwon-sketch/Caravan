import { describe, expect, it } from "vitest";

import { handleRegister } from "@/app/api/auth/register/route";
import { handleResetPassword } from "@/app/api/auth/reset-password/route";
import { handleVerifyEmail } from "@/app/api/auth/verify-email/route";
import { createAccountRoute } from "@/app/api/account/route";
import { createAccountDocumentRoute } from "@/app/api/account/documents/[documentId]/route";
import { resetEnvCache } from "@/modules/config/env";
import type { Database } from "@/modules/database/client";

type FailureBody = {
  ok: boolean;
  error: {
    code: string;
    message: string;
    requestId: string;
    details?: Record<string, unknown>;
  };
};

const unusedDb = new Proxy(
  {},
  {
    get() {
      throw new Error("The database must not be touched in this test.");
    },
  },
) as unknown as Database;

function registerRequest(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/auth/register", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      host: "localhost",
      "x-forwarded-for": "198.51.100.7",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

const VALID_REGISTRATION = {
  email: "ada@example.com",
  password: "correct-horse-battery",
  ageConfirmed: true,
};

describe("register route envelope", () => {
  it("rejects a non-JSON content type", async () => {
    const response = await handleRegister(
      new Request("http://localhost/api/auth/register", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: "email=ada@example.com",
      }),
      unusedDb,
    );
    expect(response.status).toBe(400);
  });

  it("rejects a cross-origin submission", async () => {
    const response = await handleRegister(
      registerRequest(VALID_REGISTRATION, { origin: "https://attacker.example" }),
      unusedDb,
    );
    expect(response.status).toBe(403);
    const body = (await response.json()) as FailureBody;
    expect(body.error.code).toBe("FORBIDDEN");
  });

  it("reports field errors without touching the database", async () => {
    const response = await handleRegister(
      registerRequest({ email: "not-an-email", password: "short" }),
      unusedDb,
    );
    const body = (await response.json()) as FailureBody;

    expect(response.status).toBe(400);
    expect(body.error.code).toBe("BAD_REQUEST");
    expect(
      Object.keys((body.error.details?.fields ?? {}) as Record<string, string[]>),
    ).toEqual(expect.arrayContaining(["email", "password"]));
  });

  it("refuses to create an account when email delivery is not configured", async () => {
    delete process.env.AUTH_EMAIL_TRANSPORT;
    resetEnvCache();

    const response = await handleRegister(
      registerRequest(VALID_REGISTRATION, { "x-forwarded-for": "198.51.100.8" }),
      unusedDb,
    );
    const body = (await response.json()) as FailureBody;

    expect(response.status).toBe(503);
    expect(body.error.code).toBe("NOT_CONFIGURED");
    expect(body.error.message).toMatch(/nothing was created/i);
  });

  it("never echoes the submitted password in the response", async () => {
    const response = await handleRegister(
      registerRequest(
        { ...VALID_REGISTRATION, password: "short" },
        { "x-forwarded-for": "198.51.100.9" },
      ),
      unusedDb,
    );
    const text = await response.text();
    expect(text).not.toContain("short");
    expect(text).not.toContain("correct-horse-battery");
  });
});

describe("verify and reset routes", () => {
  it("rejects a malformed verification token with a 400", async () => {
    const response = await handleVerifyEmail(
      new Request("http://localhost/api/auth/verify-email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost",
          "x-forwarded-for": "198.51.100.10",
        },
        body: JSON.stringify({ token: "nope" }),
      }),
      unusedDb,
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as FailureBody;
    expect(body.error.message).toMatch(/invalid or has expired/i);
  });

  it("rejects a reset without a token", async () => {
    const response = await handleResetPassword(
      new Request("http://localhost/api/auth/reset-password", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "localhost",
          "x-forwarded-for": "198.51.100.11",
        },
        body: JSON.stringify({ password: "correct-horse-battery" }),
      }),
      unusedDb,
    );
    expect(response.status).toBe(400);
  });
});

describe("account routes require a session", () => {
  const anonymous = { actor: async () => null, db: () => unusedDb };

  it("returns 401 for the account overview", async () => {
    const route = createAccountRoute(anonymous);
    const response = await route.GET(new Request("http://localhost/api/account"));
    expect(response.status).toBe(401);
    const body = (await response.json()) as FailureBody;
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  it("returns 401 for a profile update before reading the body", async () => {
    const route = createAccountRoute(anonymous);
    const response = await route.PATCH(
      new Request("http://localhost/api/account", {
        method: "PATCH",
        headers: { "content-type": "application/json", host: "localhost" },
        body: JSON.stringify({ displayName: "Ada" }),
      }),
    );
    expect(response.status).toBe(401);
  });

  it("returns 401 for a single document", async () => {
    const route = createAccountDocumentRoute(anonymous);
    const response = await route.GET(
      new Request("http://localhost/api/account/documents/abc"),
      "00000000-0000-0000-0000-000000000000",
    );
    expect(response.status).toBe(401);
  });
});
