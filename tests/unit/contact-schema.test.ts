import { describe, expect, it } from "vitest";

import {
  CONTACT_SUBJECTS,
  MESSAGE_MAX,
  contactSchema,
  fieldErrorsOf,
} from "@/modules/contact/schema";

const valid = {
  name: "Ada Lovelace",
  email: "ada@example.com",
  subject: "general",
  message: "I would like to know when the catalogue opens in Abuja.",
  consent: true,
};

function issuePaths(input: unknown): string[] {
  const result = contactSchema.safeParse(input);
  if (result.success) return [];
  return Object.keys(fieldErrorsOf(result.error));
}

describe("contactSchema", () => {
  it("accepts a complete message", () => {
    const result = contactSchema.safeParse(valid);
    expect(result.success).toBe(true);
  });

  it("trims the name and lowercases the email", () => {
    const result = contactSchema.safeParse({
      ...valid,
      name: "  Ada Lovelace  ",
      email: "  ADA@Example.COM  ",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.name).toBe("Ada Lovelace");
      expect(result.data.email).toBe("ada@example.com");
    }
  });

  it("rejects an invalid email address", () => {
    expect(issuePaths({ ...valid, email: "not-an-email" })).toContain("email");
    expect(issuePaths({ ...valid, email: "ada@example" })).toContain("email");
  });

  it("rejects a name that is too short or too long", () => {
    expect(issuePaths({ ...valid, name: "A" })).toContain("name");
    expect(issuePaths({ ...valid, name: "a".repeat(101) })).toContain("name");
  });

  it("rejects a message below the minimum length", () => {
    expect(issuePaths({ ...valid, message: "too short" })).toContain("message");
  });

  it("rejects a message above the maximum length", () => {
    expect(issuePaths({ ...valid, message: "a".repeat(MESSAGE_MAX + 1) })).toContain(
      "message",
    );
  });

  it("rejects an unknown subject", () => {
    expect(issuePaths({ ...valid, subject: "billing" })).toContain("subject");
  });

  it("accepts every published subject value", () => {
    for (const subject of CONTACT_SUBJECTS) {
      expect(contactSchema.safeParse({ ...valid, subject: subject.value }).success).toBe(
        true,
      );
    }
  });

  it("requires explicit consent", () => {
    expect(issuePaths({ ...valid, consent: false })).toContain("consent");
    expect(issuePaths({ ...valid, consent: undefined })).toContain("consent");
  });

  it("rejects a filled honeypot", () => {
    expect(issuePaths({ ...valid, company: "spam bot" })).toContain("company");
  });

  it("returns readable field messages", () => {
    const result = contactSchema.safeParse({ ...valid, email: "nope" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(fieldErrorsOf(result.error).email?.[0]).toBe("Enter a valid email address.");
    }
  });
});
