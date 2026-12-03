import { describe, expect, it } from "vitest";

import { buildContentSecurityPolicy, buildSecurityHeaders } from "@/lib/csp";

function directive(policy: string, name: string): string {
  return (
    policy
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${name} `)) ?? ""
  );
}

describe("buildContentSecurityPolicy", () => {
  it("includes the per-request nonce", () => {
    const policy = buildContentSecurityPolicy({ nonce: "abc123", isDev: false });
    expect(directive(policy, "script-src")).toContain("'nonce-abc123'");
  });

  it("never allows unsafe-inline scripts", () => {
    const policy = buildContentSecurityPolicy({ nonce: "n", isDev: false });
    expect(directive(policy, "script-src")).not.toContain("'unsafe-inline'");
  });

  it("uses strict-dynamic", () => {
    const policy = buildContentSecurityPolicy({ nonce: "n", isDev: false });
    expect(directive(policy, "script-src")).toContain("'strict-dynamic'");
  });

  it("adds unsafe-eval only in development", () => {
    const dev = buildContentSecurityPolicy({ nonce: "n", isDev: true });
    const prod = buildContentSecurityPolicy({ nonce: "n", isDev: false });
    expect(directive(dev, "script-src")).toContain("'unsafe-eval'");
    expect(directive(prod, "script-src")).not.toContain("'unsafe-eval'");
  });

  it("allows websockets only in development", () => {
    const dev = buildContentSecurityPolicy({ nonce: "n", isDev: true });
    const prod = buildContentSecurityPolicy({ nonce: "n", isDev: false });
    expect(directive(dev, "connect-src")).toContain("ws:");
    expect(directive(prod, "connect-src")).not.toContain("ws:");
  });

  it("forbids framing and object embedding", () => {
    const policy = buildContentSecurityPolicy({ nonce: "n", isDev: false });
    expect(directive(policy, "frame-ancestors")).toBe("frame-ancestors 'none'");
    expect(directive(policy, "object-src")).toBe("object-src 'none'");
    expect(directive(policy, "base-uri")).toBe("base-uri 'self'");
  });

  it("upgrades insecure requests in production only", () => {
    expect(buildContentSecurityPolicy({ nonce: "n", isDev: false })).toContain(
      "upgrade-insecure-requests",
    );
    expect(buildContentSecurityPolicy({ nonce: "n", isDev: true })).not.toContain(
      "upgrade-insecure-requests",
    );
  });
});

describe("buildSecurityHeaders", () => {
  it("sets baseline hardening headers", () => {
    const headers = buildSecurityHeaders({ isDev: false });
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["permissions-policy"]).toContain("camera=()");
  });

  it("sends HSTS only in production", () => {
    expect(buildSecurityHeaders({ isDev: true })["strict-transport-security"]).toBe(
      undefined,
    );
    expect(buildSecurityHeaders({ isDev: false })["strict-transport-security"]).toContain(
      "max-age=63072000",
    );
  });
});
