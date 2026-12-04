import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { systemContext } from "@/modules/auth/access";
import { getDatabase, getSqlClient } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import * as repo from "@/modules/database/repositories";
import {
  auditEvents,
  organisationInvitations,
  organisationMemberships,
} from "@/modules/database/schema";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import {
  acceptInvitation,
  createInvitation,
  describeInvitationToken,
  listInvitations,
  resendInvitation,
  revokeInvitation,
} from "@/modules/organisations/invitations";
import { createOrganisationForActor } from "@/modules/organisations/service";

import { actorFor, makeUser, truncateRegistry } from "./registry-helpers";

function actorWithEmail(userId: string, email: string) {
  return { ...actorFor(userId), email };
}

const ADMIN = systemContext("admin_console");

async function expectCode(promise: Promise<unknown>, code: string): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
    return error as AppError;
  }
  throw new Error(`Expected ${code}, but the call succeeded.`);
}

async function makeOrganisationWithOwner(email = "owner@example.com") {
  const ownerId = await makeUser(email);
  const actor = actorWithEmail(ownerId, email);
  const organisation = await createOrganisationForActor(getDatabase(), actor, {
    legalName: "Test Ventures Ltd",
    organisationTypeSlug: "startup",
    countryCode: "NG",
  });
  return { ownerId, actor, organisation };
}

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
});

describe("organisation invitations", () => {
  it("stores only a hash of the token", async () => {
    const { actor, organisation } = await makeOrganisationWithOwner();
    const created = await createInvitation(getDatabase(), actor, {
      organisationId: organisation.id,
      email: "Invitee@Example.com",
      role: "member",
    });

    expect(created.token.startsWith("crv_inv_")).toBe(true);
    expect(created.delivery.status).toBe("not_sent");
    expect(created.acceptPath).toBe(`/invitations/${created.token}`);

    const [row] = await getDatabase()
      .select()
      .from(organisationInvitations)
      .where(eq(organisationInvitations.id, created.invitation.id));
    expect(row?.tokenHash).not.toContain(created.token);
    expect(row?.email).toBe("invitee@example.com");
  });

  it("accepts a matching invitation once and creates an active membership", async () => {
    const { actor, organisation } = await makeOrganisationWithOwner();
    const created = await createInvitation(getDatabase(), actor, {
      organisationId: organisation.id,
      email: "new-member@example.com",
      role: "member",
    });
    const inviteeId = await makeUser("new-member@example.com");
    const invitee = actorWithEmail(inviteeId, "new-member@example.com");

    const accepted = await acceptInvitation(getDatabase(), invitee, created.token);
    expect(accepted).toEqual({ organisationId: organisation.id, role: "member" });

    const [membership] = await getDatabase()
      .select()
      .from(organisationMemberships)
      .where(eq(organisationMemberships.userId, inviteeId));
    expect(membership?.status).toBe("active");
    expect(membership?.role).toBe("member");

    await expectCode(acceptInvitation(getDatabase(), invitee, created.token), "CONFLICT");
  });

  it("refuses a token used by a different email without revealing the organisation", async () => {
    const { actor, organisation } = await makeOrganisationWithOwner();
    const created = await createInvitation(getDatabase(), actor, {
      organisationId: organisation.id,
      email: "intended@example.com",
      role: "member",
    });
    const otherId = await makeUser("someone-else@example.com");
    const other = actorWithEmail(otherId, "someone-else@example.com");

    const error = await expectCode(
      acceptInvitation(getDatabase(), other, created.token),
      "NOT_FOUND",
    );
    expect(error.message).toBe("That invitation link is not valid.");
  });

  it("refuses an expired invitation", async () => {
    const { actor, organisation } = await makeOrganisationWithOwner();
    const created = await createInvitation(getDatabase(), actor, {
      organisationId: organisation.id,
      email: "late@example.com",
      role: "member",
    });
    await getSqlClient().unsafe(
      `update organisation_invitations
         set created_at = now() - interval '8 days',
             expires_at = now() - interval '1 day'
       where id = $1`,
      [created.invitation.id],
    );
    const inviteeId = await makeUser("late@example.com");
    const invitee = actorWithEmail(inviteeId, "late@example.com");

    await expectCode(acceptInvitation(getDatabase(), invitee, created.token), "CONFLICT");
    expect(await describeInvitationToken(getDatabase(), created.token)).toBeNull();
  });

  it("refuses a revoked invitation", async () => {
    const { actor, organisation } = await makeOrganisationWithOwner();
    const created = await createInvitation(getDatabase(), actor, {
      organisationId: organisation.id,
      email: "revoked@example.com",
      role: "member",
    });
    await revokeInvitation(getDatabase(), actor, created.invitation.id);

    const inviteeId = await makeUser("revoked@example.com");
    const invitee = actorWithEmail(inviteeId, "revoked@example.com");
    await expectCode(acceptInvitation(getDatabase(), invitee, created.token), "CONFLICT");
  });

  it("invalidates the previous link when a new one is issued", async () => {
    const { actor, organisation } = await makeOrganisationWithOwner();
    const first = await createInvitation(getDatabase(), actor, {
      organisationId: organisation.id,
      email: "rotate@example.com",
      role: "viewer",
    });
    const second = await resendInvitation(getDatabase(), actor, first.invitation.id);
    expect(second.token).not.toBe(first.token);

    const inviteeId = await makeUser("rotate@example.com");
    const invitee = actorWithEmail(inviteeId, "rotate@example.com");
    await expectCode(acceptInvitation(getDatabase(), invitee, first.token), "NOT_FOUND");
    await acceptInvitation(getDatabase(), invitee, second.token);
  });

  it("does not allow an administrator to invite an owner", async () => {
    const { ownerId, actor, organisation } = await makeOrganisationWithOwner();
    const adminId = await makeUser("admin@example.com");
    await repo.addMembership(getDatabase(), ADMIN, {
      organisationId: organisation.id,
      userId: adminId,
      role: "administrator",
      status: "active",
    });
    const admin = actorWithEmail(adminId, "admin@example.com");
    expect(adminId).not.toBe(ownerId);

    await expectCode(
      createInvitation(getDatabase(), admin, {
        organisationId: organisation.id,
        email: "would-be-owner@example.com",
        role: "owner",
      }),
      "FORBIDDEN",
    );
    void actor;
  });

  it("keeps invitations invisible to a member without the manage permission", async () => {
    const { actor, organisation } = await makeOrganisationWithOwner();
    await createInvitation(getDatabase(), actor, {
      organisationId: organisation.id,
      email: "private@example.com",
      role: "member",
    });
    const memberId = await makeUser("plain-member@example.com");
    await repo.addMembership(getDatabase(), ADMIN, {
      organisationId: organisation.id,
      userId: memberId,
      role: "member",
      status: "active",
    });
    const member = actorWithEmail(memberId, "plain-member@example.com");
    await expectCode(
      listInvitations(getDatabase(), member, organisation.id),
      "FORBIDDEN",
    );
  });

  it("records invitation events against the organisation", async () => {
    const { actor, organisation } = await makeOrganisationWithOwner();
    const created = await createInvitation(getDatabase(), actor, {
      organisationId: organisation.id,
      email: "audited@example.com",
      role: "member",
    });
    const inviteeId = await makeUser("audited@example.com");
    await acceptInvitation(
      getDatabase(),
      actorWithEmail(inviteeId, "audited@example.com"),
      created.token,
    );

    const rows = await getDatabase()
      .select({
        eventType: auditEvents.eventType,
        organisationId: auditEvents.organisationId,
      })
      .from(auditEvents)
      .where(eq(auditEvents.organisationId, organisation.id));
    const types = rows.map((row) => row.eventType);
    expect(types).toContain("organisation.invitation_created");
    expect(types).toContain("organisation.invitation_accepted");
  });
});
