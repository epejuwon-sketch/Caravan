import { describe, expect, it } from "vitest";

import { resolveRequestId } from "@/lib/request-id";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe("resolveRequestId", () => {
  it("generates a UUID when no header is present", () => {
    expect(resolveRequestId(new Request("http://localhost/"))).toMatch(UUID);
  });

  it("preserves a well-formed inbound id", () => {
    const request = new Request("http://localhost/", {
      headers: { "x-request-id": "abc-123.valid_id" },
    });
    expect(resolveRequestId(request)).toBe("abc-123.valid_id");
  });

  it("rejects ids containing spaces or control characters", () => {
    const request = new Request("http://localhost/", {
      headers: { "x-request-id": "bad id with spaces" },
    });
    expect(resolveRequestId(request)).toMatch(UUID);
  });

  it("rejects oversized ids", () => {
    const request = new Request("http://localhost/", {
      headers: { "x-request-id": "a".repeat(101) },
    });
    expect(resolveRequestId(request)).toMatch(UUID);
  });

  it("generates a UUID when no request is supplied", () => {
    expect(resolveRequestId()).toMatch(UUID);
  });
});
