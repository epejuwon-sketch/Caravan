import { afterEach, describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import {
  requireUltronCredential,
  ULTRON_SCOPE,
  ultronIntegrationState,
} from "@/modules/integrations/ultron/service-credential";

const TOKEN = "u".repeat(48);

function requestWith(authorization?: string): Request {
  const headers: Record<string, string> = {};
  if (authorization) headers.authorization = authorization;
  return new Request(
    "https://caravan.example.com/api/v1/integrations/ultron/opportunities",
    {
      headers,
    },
  );
}

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    return (error as AppError).code;
  }
  throw new Error("Expected the call to be refused.");
}

afterEach(() => {
  delete process.env.ULTRON_SERVICE_TOKEN;
});

describe("ULTRON service credential", () => {
  it("reports the integration as off when no token is configured", () => {
    expect(ultronIntegrationState()).toBe("not_configured");
    expect(codeOf(() => requireUltronCredential(requestWith(`Bearer ${TOKEN}`)))).toBe(
      "NOT_CONFIGURED",
    );
  });

  it("ignores a token shorter than the minimum length", () => {
    process.env.ULTRON_SERVICE_TOKEN = "short";
    expect(ultronIntegrationState()).toBe("not_configured");
  });

  it("refuses a request with no bearer token", () => {
    process.env.ULTRON_SERVICE_TOKEN = TOKEN;
    expect(codeOf(() => requireUltronCredential(requestWith()))).toBe("UNAUTHORIZED");
  });

  it("refuses a request with the wrong token", () => {
    process.env.ULTRON_SERVICE_TOKEN = TOKEN;
    expect(
      codeOf(() => requireUltronCredential(requestWith(`Bearer ${"x".repeat(48)}`))),
    ).toBe("UNAUTHORIZED");
  });

  it("grants the read-only opportunity scope to the right token", () => {
    process.env.ULTRON_SERVICE_TOKEN = TOKEN;
    const credential = requireUltronCredential(requestWith(`Bearer ${TOKEN}`));
    expect(credential.scope).toBe(ULTRON_SCOPE);
    expect(credential.credentialId).toBe("ultron-command-centre");
  });
});
