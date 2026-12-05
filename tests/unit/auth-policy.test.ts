import { describe, expect, it } from "vitest";

import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  validatePasswordPolicy,
} from "@/modules/auth/password-policy";
import {
  generateToken,
  hashIdentifier,
  hashToken,
  isWellFormedToken,
} from "@/modules/auth/tokens";
import { canGrantRole, hasOrganisationPermission } from "@/modules/authz/permissions";
import {
  fieldErrorsOf,
  forgotPasswordSchema,
  loginSchema,
  profileUpdateSchema,
  registerSchema,
  resetPasswordSchema,
} from "@/modules/auth/validation";

describe("password policy", () => {
  it("requires the documented minimum length", () => {
    expect(validatePasswordPolicy("short")).toMatch(/at least/i);
    expect(validatePasswordPolicy("a".repeat(PASSWORD_MIN_LENGTH - 1))).toMatch(
      /at least/i,
    );
    expect(validatePasswordPolicy("a".repeat(PASSWORD_MIN_LENGTH))).toBeNull();
  });

  it("rejects passwords above the maximum length", () => {
    expect(validatePasswordPolicy("a".repeat(PASSWORD_MAX_LENGTH + 1))).toMatch(
      /no more than/i,
    );
  });

  it("rejects whitespace-only passwords", () => {
    expect(validatePasswordPolicy("            ")).toMatch(/only spaces/i);
  });

  it("rejects common passwords", () => {
    expect(validatePasswordPolicy("passwordpassword")).toMatch(/too common/i);
  });

  it("rejects passwords containing the email local part", () => {
    expect(
      validatePasswordPolicy("grace-2024-passphrase", { email: "grace@example.com" }),
    ).toMatch(/email address/i);
  });

  it("rejects passwords containing the display name", () => {
    expect(
      validatePasswordPolicy("lovelace-2024-pass", { displayName: "Lovelace" }),
    ).toMatch(/name/i);
  });
});

describe("single-use tokens", () => {
  it("generates a 256-bit URL-safe token and stores only its digest", () => {
    const { token, hash } = generateToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(hashToken(token));
    expect(hash).not.toContain(token);
  });

  it("produces distinct tokens", () => {
    expect(generateToken().token).not.toBe(generateToken().token);
  });

  it("rejects malformed tokens before any database work", () => {
    expect(isWellFormedToken("not-a-token")).toBe(false);
    expect(isWellFormedToken("a".repeat(43))).toBe(true);
    expect(isWellFormedToken("a".repeat(44))).toBe(false);
    expect(isWellFormedToken("../../etc/passwd")).toBe(false);
  });

  it("hashes identifiers without keeping the original", () => {
    expect(hashIdentifier("203.0.113.5")).toMatch(/^[0-9a-f]{64}$/);
    expect(hashIdentifier(undefined)).toBeNull();
  });
});

describe("organisation permission matrix", () => {
  it("gives owners every permission", () => {
    expect(hasOrganisationPermission("owner", "organisation:archive")).toBe(true);
    expect(hasOrganisationPermission("owner", "organisation:transfer_ownership")).toBe(
      true,
    );
    expect(hasOrganisationPermission("owner", "application:modify")).toBe(true);
  });

  it("limits administrators to management, not ownership", () => {
    expect(
      hasOrganisationPermission("administrator", "organisation:manage_members"),
    ).toBe(true);
    expect(
      hasOrganisationPermission("administrator", "organisation:transfer_ownership"),
    ).toBe(false);
    expect(hasOrganisationPermission("administrator", "organisation:archive")).toBe(
      false,
    );
  });

  it("keeps viewers out of applicant data", () => {
    expect(hasOrganisationPermission("viewer", "organisation:view")).toBe(true);
    expect(hasOrganisationPermission("viewer", "application:view")).toBe(false);
    expect(hasOrganisationPermission("viewer", "application:modify")).toBe(false);
  });

  it("never allows a member to grant a role at or above their own", () => {
    expect(canGrantRole("member", "member")).toBe(false);
    expect(canGrantRole("administrator", "administrator")).toBe(false);
    expect(canGrantRole("administrator", "member")).toBe(true);
    expect(canGrantRole("owner", "administrator")).toBe(true);
    expect(canGrantRole("owner", "owner")).toBe(false);
  });
});

describe("auth validation schemas", () => {
  it("normalises email addresses", () => {
    const parsed = registerSchema.parse({
      email: "  Ada@Example.COM ",
      password: "correct-horse-battery",
      ageConfirmed: true,
    });
    expect(parsed.email).toBe("ada@example.com");
  });

  it("refuses registration without an adult age confirmation", () => {
    const missing = registerSchema.safeParse({
      email: "ada@example.com",
      password: "correct-horse-battery",
    });
    expect(missing.success).toBe(false);
    if (!missing.success) {
      expect(fieldErrorsOf(missing.error).ageConfirmed?.[0]).toMatch(/18 or over/i);
    }

    const declined = registerSchema.safeParse({
      email: "ada@example.com",
      password: "correct-horse-battery",
      ageConfirmed: false,
    });
    expect(declined.success).toBe(false);
  });

  it("rejects weak passwords at the edge", () => {
    const result = registerSchema.safeParse({
      email: "ada@example.com",
      password: "short",
      ageConfirmed: true,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(fieldErrorsOf(result.error).password?.[0]).toMatch(/at least/i);
    }
  });

  it("accepts an unknown email on the login schema without revealing policy", () => {
    const result = loginSchema.safeParse({ email: "nobody@example.com", password: "x" });
    expect(result.success).toBe(true);
  });

  it("rejects extra fields on profile updates", () => {
    expect(profileUpdateSchema.safeParse({ role: "admin" }).success).toBe(false);
    expect(profileUpdateSchema.safeParse({ displayName: "Ada" }).success).toBe(true);
  });

  it("requires a token for reset and forgot-password payloads", () => {
    expect(
      resetPasswordSchema.safeParse({ password: "correct-horse-battery" }).success,
    ).toBe(false);
    expect(forgotPasswordSchema.safeParse({ email: "not-an-email" }).success).toBe(false);
  });
});
