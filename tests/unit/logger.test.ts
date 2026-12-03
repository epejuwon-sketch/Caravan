import { describe, expect, it } from "vitest";

import { redactString, redactValue } from "@/lib/logger";

describe("redactString", () => {
  it("removes database credentials from connection strings", () => {
    const input = "postgresql://caravan:supersecret@db.internal:5432/caravan";
    const output = redactString(input);
    expect(output).not.toContain("supersecret");
    expect(output).toContain("postgresql://***@db.internal:5432/caravan");
  });

  it("masks Paystack keys", () => {
    const output = redactString("key=sk_test_abcdef123456");
    expect(output).toBe("key=sk_test_***");
  });

  it("masks Flutterwave keys", () => {
    const output = redactString("FLWSECK_TEST-abcdef123456");
    expect(output).not.toContain("abcdef123456");
  });

  it("masks bearer tokens", () => {
    const output = redactString("Authorization: Bearer abc.def.ghi");
    expect(output).toBe("Authorization: Bearer ***");
  });

  it("masks long hex values", () => {
    const output = redactString(`token ${"a".repeat(64)}`);
    expect(output).not.toContain("a".repeat(64));
  });

  it("masks secret-looking key=value pairs", () => {
    const output = redactString("AUTH_SECRET=plaintextvalue API_KEY=abc123");
    expect(output).not.toContain("plaintextvalue");
    expect(output).not.toContain("abc123");
  });
});

describe("redactValue", () => {
  it("redacts nested objects", () => {
    const output = redactValue({
      config: { url: "postgres://user:pw@host/db" },
      list: ["sk_test_xyz"],
    });
    const serialised = JSON.stringify(output);
    expect(serialised).not.toContain("pw@");
    expect(serialised).not.toContain("sk_test_xyz");
  });

  it("keeps error messages but redacts secrets inside them", () => {
    const output = redactValue(new Error("failed to connect postgres://u:p@h/db"));
    const serialised = JSON.stringify(output);
    expect(serialised).toContain("failed to connect");
    expect(serialised).not.toContain("u:p@h");
  });

  it("truncates very deep structures", () => {
    type Nested = { next?: Nested };
    const deep: Nested = {};
    let cursor = deep;
    for (let i = 0; i < 10; i += 1) {
      cursor.next = {};
      cursor = cursor.next;
    }
    const serialised = JSON.stringify(redactValue(deep));
    expect(serialised).toContain("[truncated]");
  });
});
