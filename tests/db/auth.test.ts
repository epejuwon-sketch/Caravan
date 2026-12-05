import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { getAccountOverview, listAccountDocuments } from "@/modules/accounts/service";
import { resolveActor, type Actor } from "@/modules/auth/actor";
import { getEmailTransportState } from "@/modules/auth/email";
import { SESSION_IDLE_MS } from "@/modules/auth/policy";
import {
  authenticateWithPassword,
  endSession,
  registerAccount,
  requestPasswordReset,
  resendVerificationEmail,
  resetPasswordWithToken,
  revokeAllSessions,
  startSession,
  verifyEmailToken,
} from "@/modules/auth/service";
import {
  changeMemberRole,
  listOrganisationMembers,
  removeMember,
  requireOrganisationPermission,
  transferOwnership,
} from "@/modules/authz/organisation";
import { requireDocumentAccess } from "@/modules/authz/resources";
import { resetEnvCache } from "@/modules/config/env";
import { systemContext } from "@/modules/auth/access";
import { getDatabase, getSqlClient } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import * as repo from "@/modules/database/repositories";
import {
  auditEvents,
  authCredentials,
  authSessions,
  authTokens,
  documents,
  organisationMemberships,
  users,
} from "@/modules/database/schema";
import { seedReferenceData } from "@/modules/database/seed/reference-data";

const PASSWORD = "correct-horse-battery";
const SYSTEM = systemContext("account_lifecycle");
const NEW_PASSWORD = "staple-battery-correct";

let outboxDir: string;

async function capture<T>(operation: Promise<T>): Promise<T | AppError> {
  try {
    return await operation;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
}

function readLatestToken(): string {
  const files = readdirSync(outboxDir).sort();
  const latest = files[files.length - 1];
  if (!latest) throw new Error("No message was written to the outbox.");
  const text = readFileSync(path.join(outboxDir, latest), "utf8");
  const match = /token=([A-Za-z0-9_-]{43})/.exec(text);
  if (!match?.[1]) throw new Error("No token in the outbox message.");
  return match[1];
}

async function register(email: string): Promise<void> {
  const outcome = await registerAccount(getDatabase(), {
    email,
    password: PASSWORD,
    ageConfirmed: true,
  });
  expect(outcome.status).toBe("created");
}

async function registerAndVerify(email: string): Promise<string> {
  await register(email);
  const token = readLatestToken();
  await verifyEmailToken(getDatabase(), token);
  const user = await repo.findUserByEmail(getDatabase(), SYSTEM, email);
  if (!user) throw new Error("User missing after registration.");
  return user.id;
}

function actorFor(userId: string, email = "actor@example.com"): Actor {
  return {
    userId,
    email,
    displayName: null,
    status: "active",
    emailVerified: true,
    sessionId: "00000000-0000-0000-0000-000000000000",
    sessionExpiresAt: new Date(Date.now() + 60_000),
  };
}

beforeAll(async () => {
  outboxDir = mkdtempSync(path.join(tmpdir(), "caravan-mail-"));
  process.env.AUTH_SECRET = "test-only-secret-value-that-is-long-enough-32";
  process.env.AUTH_EMAIL_TRANSPORT = "outbox";
  process.env.AUTH_MAIL_OUTBOX_DIR = outboxDir;
  resetEnvCache();

  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

afterAll(() => {
  rmSync(outboxDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await getSqlClient().unsafe(`truncate table
    audit_events,
    auth_tokens,
    auth_sessions,
    auth_credentials,
    documents,
    applications,
    organisation_memberships,
    organisations,
    users
    cascade`);
  rmSync(outboxDir, { recursive: true, force: true });
  process.env.AUTH_EMAIL_TRANSPORT = "outbox";
  resetEnvCache();
});

describe("registration", () => {
  it("stores an Argon2id hash and a hashed verification token", async () => {
    await register("ada@example.com");
    const user = await repo.findUserByEmail(getDatabase(), SYSTEM, "ada@example.com");
    expect(user).toBeDefined();

    const [credential] = await getDatabase()
      .select()
      .from(authCredentials)
      .where(eq(authCredentials.userId, user!.id));

    expect(credential?.passwordHash.startsWith("$argon2id$")).toBe(true);
    expect(credential?.passwordHash).not.toContain(PASSWORD);

    const tokens = await getDatabase().select().from(authTokens);
    expect(tokens).toHaveLength(1);
    expect(tokens[0]?.purpose).toBe("email_verification");
    expect(tokens[0]?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(tokens[0]?.tokenHash).not.toBe(readLatestToken());
  });

  it("writes a verification message and an audit event without secrets", async () => {
    await register("ada@example.com");
    const [event] = await getDatabase()
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.eventType, "auth.registered"));

    expect(event).toBeDefined();
    expect(JSON.stringify(event?.metadata)).not.toMatch(/password|token/i);
  });

  it("returns the same outcome for an address that already exists", async () => {
    await register("ada@example.com");
    const second = await registerAccount(getDatabase(), {
      email: "ada@example.com",
      password: "another-long-password",
      ageConfirmed: true,
    });
    expect(second.status).toBe("existing");
    expect(await getDatabase().select().from(users)).toHaveLength(1);
  });

  it("refuses to create an account when email delivery is not configured", async () => {
    process.env.AUTH_EMAIL_TRANSPORT = "none";
    resetEnvCache();
    expect(getEmailTransportState()).toBe("not_configured");

    const result = await capture(
      registerAccount(getDatabase(), {
        email: "ada@example.com",
        password: PASSWORD,
        ageConfirmed: true,
      }),
    );
    expect(result).toBeInstanceOf(AppError);
    expect((result as AppError).code).toBe("NOT_CONFIGURED");
    expect(await getDatabase().select().from(users)).toHaveLength(0);
  });
});

describe("email verification", () => {
  it("verifies once and refuses a replay", async () => {
    await register("ada@example.com");
    const token = readLatestToken();

    await verifyEmailToken(getDatabase(), token);
    const user = await repo.findUserByEmail(getDatabase(), SYSTEM, "ada@example.com");
    expect(user?.emailVerifiedAt).not.toBeNull();

    const replay = await capture(verifyEmailToken(getDatabase(), token));
    expect(replay).toBeInstanceOf(AppError);
    expect((replay as AppError).code).toBe("BAD_REQUEST");
  });

  it("rejects malformed tokens without touching the database", async () => {
    const result = await capture(verifyEmailToken(getDatabase(), "not-a-real-token"));
    expect(result).toBeInstanceOf(AppError);
  });

  it("does not reveal whether an address exists when resending", async () => {
    await expect(
      resendVerificationEmail(getDatabase(), "nobody@example.com"),
    ).resolves.toBeUndefined();
  });
});

describe("sign-in", () => {
  it("blocks unverified accounts and never reveals that the account exists", async () => {
    await register("ada@example.com");
    const outcome = await authenticateWithPassword(getDatabase(), {
      email: "ada@example.com",
      password: PASSWORD,
    });
    expect(outcome).toEqual({ ok: false, code: "email_not_verified" });

    const unknown = await authenticateWithPassword(getDatabase(), {
      email: "nobody@example.com",
      password: PASSWORD,
    });
    expect(unknown).toEqual({ ok: false, code: "invalid_credentials" });
  });

  it("accepts a verified account and rejects a wrong password", async () => {
    await registerAndVerify("ada@example.com");

    const wrong = await authenticateWithPassword(getDatabase(), {
      email: "ada@example.com",
      password: "wrong-password-value",
    });
    expect(wrong).toEqual({ ok: false, code: "invalid_credentials" });

    const right = await authenticateWithPassword(getDatabase(), {
      email: "ada@example.com",
      password: PASSWORD,
    });
    expect(right.ok).toBe(true);
  });

  it("locks an account after five failures and refuses the correct password", async () => {
    const userId = await registerAndVerify("ada@example.com");

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await authenticateWithPassword(getDatabase(), {
        email: "ada@example.com",
        password: `wrong-${attempt}-password`,
      });
    }

    const [credential] = await getDatabase()
      .select()
      .from(authCredentials)
      .where(eq(authCredentials.userId, userId));
    expect(credential?.lockedUntil).not.toBeNull();

    const locked = await authenticateWithPassword(getDatabase(), {
      email: "ada@example.com",
      password: PASSWORD,
    });
    expect(locked).toEqual({ ok: false, code: "invalid_credentials" });
  });

  it("blocks suspended accounts even with the right password", async () => {
    const userId = await registerAndVerify("ada@example.com");
    await getDatabase()
      .update(users)
      .set({ status: "suspended" })
      .where(eq(users.id, userId));

    const outcome = await authenticateWithPassword(getDatabase(), {
      email: "ada@example.com",
      password: PASSWORD,
    });
    expect(outcome).toEqual({ ok: false, code: "account_unavailable" });
  });
});

describe("password reset", () => {
  it("changes the password and revokes every session", async () => {
    const userId = await registerAndVerify("ada@example.com");
    const session = await startSession(getDatabase(), userId);

    await requestPasswordReset(getDatabase(), "ada@example.com");
    const token = readLatestToken();
    await resetPasswordWithToken(getDatabase(), token, NEW_PASSWORD);

    const oldPassword = await authenticateWithPassword(getDatabase(), {
      email: "ada@example.com",
      password: PASSWORD,
    });
    expect(oldPassword).toEqual({ ok: false, code: "invalid_credentials" });

    const newPassword = await authenticateWithPassword(getDatabase(), {
      email: "ada@example.com",
      password: NEW_PASSWORD,
    });
    expect(newPassword.ok).toBe(true);

    expect(await resolveActor(getDatabase(), session.id)).toBeNull();
    const [row] = await getDatabase()
      .select()
      .from(authSessions)
      .where(eq(authSessions.id, session.id));
    expect(row?.revokedReason).toBe("password_reset");
  });

  it("cannot reuse a reset token", async () => {
    await registerAndVerify("ada@example.com");
    await requestPasswordReset(getDatabase(), "ada@example.com");
    const token = readLatestToken();
    await resetPasswordWithToken(getDatabase(), token, NEW_PASSWORD);

    const replay = await capture(
      resetPasswordWithToken(getDatabase(), token, "third-long-password"),
    );
    expect(replay).toBeInstanceOf(AppError);
  });

  it("does nothing for an address with no account", async () => {
    await expect(
      requestPasswordReset(getDatabase(), "nobody@example.com"),
    ).resolves.toBeUndefined();
  });
});

describe("sessions", () => {
  it("resolves an actor from a live session row", async () => {
    const userId = await registerAndVerify("ada@example.com");
    const session = await startSession(getDatabase(), userId);

    const actor = await resolveActor(getDatabase(), session.id);
    expect(actor?.userId).toBe(userId);
    expect(actor?.emailVerified).toBe(true);
  });

  it("stops resolving after revocation", async () => {
    const userId = await registerAndVerify("ada@example.com");
    const session = await startSession(getDatabase(), userId);

    await endSession(getDatabase(), session.id, userId, "logout");
    expect(await resolveActor(getDatabase(), session.id)).toBeNull();
  });

  it("expires idle sessions and records why", async () => {
    const userId = await registerAndVerify("ada@example.com");
    const session = await startSession(getDatabase(), userId);

    const later = new Date(Date.now() + SESSION_IDLE_MS + 60_000);
    expect(await resolveActor(getDatabase(), session.id, later)).toBeNull();

    const [row] = await getDatabase()
      .select()
      .from(authSessions)
      .where(eq(authSessions.id, session.id));
    expect(row?.revokedReason).toBe("idle_timeout");
  });

  it("refuses a session for a suspended account", async () => {
    const userId = await registerAndVerify("ada@example.com");
    const session = await startSession(getDatabase(), userId);
    await getDatabase()
      .update(users)
      .set({ status: "suspended" })
      .where(eq(users.id, userId));

    expect(await resolveActor(getDatabase(), session.id)).toBeNull();
  });

  it("revokes all sessions for a user", async () => {
    const userId = await registerAndVerify("ada@example.com");
    const first = await startSession(getDatabase(), userId);
    const second = await startSession(getDatabase(), userId);

    expect(await revokeAllSessions(getDatabase(), userId, "security")).toBe(2);
    expect(await resolveActor(getDatabase(), first.id)).toBeNull();
    expect(await resolveActor(getDatabase(), second.id)).toBeNull();
  });
});

describe("organisation authorisation", () => {
  async function makeOrganisationWithRoles() {
    const ownerId = await registerAndVerify("owner@example.com");
    const adminId = await registerAndVerify("admin@example.com");
    const memberId = await registerAndVerify("member@example.com");
    const outsiderId = await registerAndVerify("outsider@example.com");

    const organisation = await repo.createOrganisation(
      getDatabase(),
      systemContext("admin_console"),
      {
        legalName: "Acme Ventures Ltd",
        organisationTypeSlug: "startup",
        countryCode: "NG",
        sectorSlug: "technology",
        sizeCategory: "small",
      },
    );

    await repo.addMembership(getDatabase(), systemContext("admin_console"), {
      organisationId: organisation.id,
      userId: ownerId,
      role: "owner",
      status: "active",
    });
    await repo.addMembership(getDatabase(), systemContext("admin_console"), {
      organisationId: organisation.id,
      userId: adminId,
      role: "administrator",
      status: "active",
    });
    await repo.addMembership(getDatabase(), systemContext("admin_console"), {
      organisationId: organisation.id,
      userId: memberId,
      role: "member",
      status: "active",
    });

    return { organisationId: organisation.id, ownerId, adminId, memberId, outsiderId };
  }

  it("reports a non-member's organisation as not found", async () => {
    const { organisationId, outsiderId } = await makeOrganisationWithRoles();
    const result = await capture(
      requireOrganisationPermission(
        getDatabase(),
        actorFor(outsiderId),
        organisationId,
        "organisation:view",
      ),
    );
    expect(result).toBeInstanceOf(AppError);
    expect((result as AppError).code).toBe("NOT_FOUND");
  });

  it("refuses a member the manage-members permission", async () => {
    const { organisationId, memberId } = await makeOrganisationWithRoles();
    const result = await capture(
      requireOrganisationPermission(
        getDatabase(),
        actorFor(memberId),
        organisationId,
        "organisation:manage_members",
      ),
    );
    expect((result as AppError).code).toBe("FORBIDDEN");
  });

  it("stops an administrator granting administrator", async () => {
    const { organisationId, adminId, memberId } = await makeOrganisationWithRoles();
    const result = await capture(
      changeMemberRole(getDatabase(), actorFor(adminId), {
        organisationId,
        targetUserId: memberId,
        role: "administrator",
      }),
    );
    expect((result as AppError).code).toBe("FORBIDDEN");
  });

  it("lets an owner change a role and records it", async () => {
    const { organisationId, ownerId, memberId } = await makeOrganisationWithRoles();
    await changeMemberRole(getDatabase(), actorFor(ownerId), {
      organisationId,
      targetUserId: memberId,
      role: "administrator",
    });

    const members = await listOrganisationMembers(
      getDatabase(),
      actorFor(ownerId),
      organisationId,
    );
    expect(members.find((row) => row.userId === memberId)?.role).toBe("administrator");

    const [event] = await getDatabase()
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.eventType, "organisation.role_changed"));
    expect(event).toBeDefined();
  });

  it("refuses to remove the last owner", async () => {
    const { organisationId, ownerId } = await makeOrganisationWithRoles();
    const result = await capture(
      removeMember(getDatabase(), actorFor(ownerId), {
        organisationId,
        targetUserId: ownerId,
      }),
    );
    expect((result as AppError).code).toBe("CONFLICT");
  });

  it("transfers ownership and demotes the previous owner", async () => {
    const { organisationId, ownerId, adminId } = await makeOrganisationWithRoles();
    await transferOwnership(getDatabase(), actorFor(ownerId), {
      organisationId,
      newOwnerUserId: adminId,
    });

    const rows = await getDatabase()
      .select()
      .from(organisationMemberships)
      .where(eq(organisationMemberships.organisationId, organisationId));
    expect(rows.find((row) => row.userId === adminId)?.role).toBe("owner");
    expect(rows.find((row) => row.userId === ownerId)?.role).toBe("administrator");
    expect(rows.filter((row) => row.role === "owner")).toHaveLength(1);
  });
});

describe("document and account isolation", () => {
  it("treats another user's document as not found", async () => {
    const ownerId = await registerAndVerify("owner@example.com");
    const otherId = await registerAndVerify("other@example.com");

    const document = await repo.createDocumentMetadata(getDatabase(), actorFor(ownerId), {
      ownerUserId: ownerId,
      categorySlug: "registration-certificate",
      displayName: "CAC certificate.pdf",
    });

    await expect(
      requireDocumentAccess(getDatabase(), actorFor(ownerId), document.id),
    ).resolves.toMatchObject({ id: document.id });

    const result = await capture(
      requireDocumentAccess(getDatabase(), actorFor(otherId), document.id),
    );
    expect((result as AppError).code).toBe("NOT_FOUND");
  });

  it("lists only the actor's own documents and counts", async () => {
    const adaId = await registerAndVerify("ada@example.com");
    const bobId = await registerAndVerify("bob@example.com");

    await repo.createDocumentMetadata(getDatabase(), actorFor(adaId), {
      ownerUserId: adaId,
      categorySlug: "registration-certificate",
      displayName: "Ada CAC.pdf",
    });
    await repo.createDocumentMetadata(getDatabase(), actorFor(bobId), {
      ownerUserId: bobId,
      categorySlug: "registration-certificate",
      displayName: "Bob CAC.pdf",
    });

    const adaDocuments = await listAccountDocuments(getDatabase(), actorFor(adaId));
    expect(adaDocuments.map((row) => row.displayName)).toEqual(["Ada CAC.pdf"]);

    const overview = await getAccountOverview(getDatabase(), actorFor(adaId));
    expect(overview.counts.documents).toBe(1);
    expect(overview.user.id).toBe(adaId);
  });

  it("never exposes a password hash or storage key in account responses", async () => {
    const userId = await registerAndVerify("ada@example.com");
    await repo.createDocumentMetadata(getDatabase(), actorFor(userId), {
      ownerUserId: userId,
      categorySlug: "registration-certificate",
      displayName: "CAC.pdf",
      storageKey: "private/key.pdf",
    });

    const overview = await getAccountOverview(getDatabase(), actorFor(userId));
    expect(JSON.stringify(overview)).not.toMatch(/argon2|passwordHash|private\/key/);

    const documentsList = await listAccountDocuments(getDatabase(), actorFor(userId));
    expect(JSON.stringify(documentsList)).not.toContain("private/key");
    expect(await getDatabase().select().from(documents)).toHaveLength(1);
  });
});
