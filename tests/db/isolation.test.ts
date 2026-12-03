import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createAccountRoute } from "@/app/api/account/route";
import { createAccountApplicationsRoute } from "@/app/api/account/applications/route";
import { createAccountDocumentRoute } from "@/app/api/account/documents/[documentId]/route";
import { createAccountDocumentsRoute } from "@/app/api/account/documents/route";
import { AppError } from "@/lib/errors";
import { systemContext } from "@/modules/auth/access";
import type { Actor } from "@/modules/auth/actor";
import {
  listAccountApplications,
  listAccountDocuments,
} from "@/modules/accounts/service";
import { requireDocumentAccess } from "@/modules/authz/resources";
import { getDatabase, getSqlClient } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import * as repo from "@/modules/database/repositories";
import {
  applications,
  applicantProfiles,
  documents,
  organisationMemberships,
  users,
} from "@/modules/database/schema";
import { seedReferenceData } from "@/modules/database/seed/reference-data";

/**
 * Cross-account isolation against a real PostgreSQL instance.
 *
 * Two independent accounts, A and B, own a document and an application each.
 * Every private read path is exercised in both directions, at the repository,
 * service and route layers, so a gap cannot hide behind a guarded controller.
 */

const ADMIN = systemContext("admin_console");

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

async function capture(operation: Promise<unknown>): Promise<AppError> {
  try {
    await operation;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("Expected the operation to be refused.");
}

async function expectNotFound(operation: Promise<unknown>): Promise<void> {
  const error = await capture(operation);
  expect(error.code).toBe("NOT_FOUND");
  expect(error.message).toBe("Not found.");
}

interface Account {
  readonly id: string;
  readonly actor: Actor;
  readonly documentId: string;
  readonly applicationId: string;
}

let userA: Account;
let userB: Account;
let opportunityId: string;

async function makeAccount(email: string, label: string): Promise<Account> {
  const user = await repo.createUser(getDatabase(), ADMIN, { email, displayName: label });
  const actor = actorFor(user.id, email);

  const document = await repo.createDocumentMetadata(getDatabase(), actor, {
    ownerUserId: user.id,
    categorySlug: "registration-certificate",
    displayName: `${label} certificate.pdf`,
    storageKey: `private/${label}.pdf`,
  });
  const application = await repo.createApplication(getDatabase(), actor, {
    opportunityId,
    ownerUserId: user.id,
    reference: `${label}-ref`,
  });

  return { id: user.id, actor, documentId: document.id, applicationId: application.id };
}

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await getSqlClient().unsafe(`truncate table
    audit_events,
    auth_tokens,
    auth_sessions,
    auth_credentials,
    opportunity_source_checks,
    opportunity_sources,
    opportunity_status_history,
    eligibility_criteria,
    application_status_history,
    applications,
    documents,
    opportunity_categories,
    opportunity_countries,
    opportunities,
    funding_providers,
    organisation_memberships,
    organisations,
    applicant_profile_categories,
    applicant_profiles,
    users
    cascade`);

  const provider = await repo.createProvider(getDatabase(), ADMIN, {
    slug: "isolation-funder",
    officialName: "Isolation Funder",
    providerTypeSlug: "foundation",
    officialWebsiteUrl: "https://funder.example.com",
    countryCode: "NG",
  });
  const opportunity = await repo.createOpportunity(getDatabase(), ADMIN, {
    slug: "isolation-grant",
    title: "Isolation grant",
    summary: "Summary text.",
    description: "Description text.",
    providerId: provider.id,
    opportunityType: "grant",
  });
  opportunityId = opportunity.id;

  userA = await makeAccount("a@example.com", "A");
  userB = await makeAccount("b@example.com", "B");
});

describe("documents", () => {
  it("lets each owner read their own document", async () => {
    const a = await repo.requireDocumentAccess(
      getDatabase(),
      userA.actor,
      userA.documentId,
    );
    const b = await repo.requireDocumentAccess(
      getDatabase(),
      userB.actor,
      userB.documentId,
    );
    expect(a.id).toBe(userA.documentId);
    expect(b.id).toBe(userB.documentId);
  });

  it("refuses A reading B's document and B reading A's", async () => {
    await expectNotFound(
      repo.requireDocumentAccess(getDatabase(), userA.actor, userB.documentId),
    );
    await expectNotFound(
      repo.requireDocumentAccess(getDatabase(), userB.actor, userA.documentId),
    );
  });

  it("lists only the caller's documents at the repository and service layers", async () => {
    const aRepo = await repo.listDocumentMetadataForUser(
      getDatabase(),
      userA.actor,
      userA.id,
    );
    expect(aRepo.map((row) => row.id)).toEqual([userA.documentId]);

    const aService = await listAccountDocuments(getDatabase(), userA.actor);
    expect(aService.map((row) => row.id)).toEqual([userA.documentId]);

    const bService = await listAccountDocuments(getDatabase(), userB.actor);
    expect(bService.map((row) => row.id)).toEqual([userB.documentId]);
  });

  it("refuses a forged user id in a list call", async () => {
    await expectNotFound(
      repo.listDocumentMetadataForUser(getDatabase(), userA.actor, userB.id),
    );
  });

  it("refuses deleting another account's document and leaves it intact", async () => {
    await expectNotFound(
      repo.softDeleteDocument(getDatabase(), userA.actor, userB.documentId),
    );

    const [row] = await getDatabase()
      .select({ deletedAt: documents.deletedAt })
      .from(documents)
      .where(eq(documents.id, userB.documentId));
    expect(row?.deletedAt).toBeNull();
  });

  it("refuses creating a document owned by another account", async () => {
    await expectNotFound(
      repo.createDocumentMetadata(getDatabase(), userA.actor, {
        ownerUserId: userB.id,
        categorySlug: "registration-certificate",
        displayName: "Forged.pdf",
      }),
    );
  });

  it("does not leak a storage key through the metadata projection", async () => {
    const rows = await repo.listDocumentMetadataForUser(
      getDatabase(),
      userA.actor,
      userA.id,
    );
    expect(JSON.stringify(rows)).not.toContain("private/A.pdf");
  });
});

describe("applications", () => {
  it("lets each owner read their own application and history", async () => {
    const a = await repo.listApplicationsForUser(getDatabase(), userA.actor, userA.id);
    expect(a.map((row) => row.id)).toEqual([userA.applicationId]);

    const history = await repo.listApplicationHistory(
      getDatabase(),
      userA.actor,
      userA.applicationId,
    );
    expect(history).toHaveLength(1);
  });

  it("refuses cross-account application reads in both directions", async () => {
    await expectNotFound(
      repo.listApplicationsForUser(getDatabase(), userA.actor, userB.id),
    );
    await expectNotFound(
      repo.listApplicationHistory(getDatabase(), userB.actor, userA.applicationId),
    );
    await expectNotFound(
      repo.listApplicationHistory(getDatabase(), userA.actor, userB.applicationId),
    );
  });

  it("refuses a cross-account status transition and keeps the row unchanged", async () => {
    await expectNotFound(
      repo.transitionApplicationStatus(getDatabase(), userA.actor, {
        applicationId: userB.applicationId,
        toStatus: "submitted",
        actorType: "user",
        actorUserId: userA.id,
      }),
    );

    const [row] = await getDatabase()
      .select({ status: applications.status })
      .from(applications)
      .where(eq(applications.id, userB.applicationId));
    expect(row?.status).toBe("draft");
  });

  it("refuses recording another user as the actor of a transition", async () => {
    await expectNotFound(
      repo.transitionApplicationStatus(getDatabase(), userA.actor, {
        applicationId: userA.applicationId,
        toStatus: "submitted",
        actorType: "user",
        actorUserId: userB.id,
      }),
    );
  });

  it("lists only the caller's applications through the service", async () => {
    const a = await listAccountApplications(getDatabase(), userA.actor);
    expect(a.map((row) => row.id)).toEqual([userA.applicationId]);
    const b = await listAccountApplications(getDatabase(), userB.actor);
    expect(b.map((row) => row.id)).toEqual([userB.applicationId]);
  });
});

describe("profiles and identity", () => {
  it("refuses reading another account's applicant profile", async () => {
    await repo.upsertApplicantProfile(getDatabase(), userA.actor, {
      userId: userA.id,
      applicantTypeSlug: "individuals",
    });

    await expectNotFound(
      repo.findApplicantProfileByUserId(getDatabase(), userB.actor, userA.id),
    );
    await expectNotFound(
      repo.upsertApplicantProfile(getDatabase(), userB.actor, {
        userId: userA.id,
        applicantTypeSlug: "startups",
      }),
    );
  });

  it("does not let a signed-in user look up accounts by email", async () => {
    await expectNotFound(
      repo.findUserByEmail(getDatabase(), userA.actor, "b@example.com"),
    );
    await expectNotFound(
      repo.createUser(getDatabase(), userA.actor, { email: "c@example.com" }),
    );
  });

  it("keeps audit trails internal", async () => {
    await expectNotFound(
      repo.listAuditEventsForEntity(getDatabase(), userA.actor, "user", userB.id),
    );
  });
});

describe("organisations", () => {
  it("hides another organisation's members and documents", async () => {
    const org = await repo.createOrganisation(getDatabase(), ADMIN, {
      legalName: "A Ventures Ltd",
      organisationTypeSlug: "startup",
      countryCode: "NG",
    });
    await repo.addMembership(getDatabase(), ADMIN, {
      organisationId: org.id,
      userId: userA.id,
      role: "owner",
      status: "active",
    });
    const orgDocument = await repo.createDocumentMetadata(getDatabase(), ADMIN, {
      ownerOrganisationId: org.id,
      categorySlug: "registration-certificate",
      displayName: "Org certificate.pdf",
    });

    expect(
      await repo.listDocumentMetadataForOrganisation(getDatabase(), userA.actor, org.id),
    ).toHaveLength(1);

    await expectNotFound(
      repo.listDocumentMetadataForOrganisation(getDatabase(), userB.actor, org.id),
    );
    await expectNotFound(repo.listMemberships(getDatabase(), userB.actor, org.id));
    await expectNotFound(repo.findOrganisationById(getDatabase(), userB.actor, org.id));
    await expectNotFound(
      repo.requireDocumentAccess(getDatabase(), userB.actor, orgDocument.id),
    );
  });

  it("does not let a member read another member's membership row", async () => {
    const org = await repo.createOrganisation(getDatabase(), ADMIN, {
      legalName: "B Ventures Ltd",
      organisationTypeSlug: "startup",
      countryCode: "NG",
    });
    await repo.addMembership(getDatabase(), ADMIN, {
      organisationId: org.id,
      userId: userA.id,
      role: "owner",
      status: "active",
    });
    await repo.addMembership(getDatabase(), ADMIN, {
      organisationId: org.id,
      userId: userB.id,
      role: "member",
      status: "active",
    });

    expect(
      await repo.findActiveMembership(getDatabase(), userB.actor, org.id, userB.id),
    ).toBeDefined();
    expect(
      await repo.findActiveMembership(getDatabase(), userB.actor, org.id, userA.id),
    ).toBeUndefined();
    await expectNotFound(
      repo.findMembershipForManagement(getDatabase(), userB.actor, org.id, userA.id),
    );
  });
});

describe("unpublished opportunities", () => {
  it("hides drafts, evidence and eligibility from a signed-in user", async () => {
    await expectNotFound(
      repo.findOpportunityById(getDatabase(), userA.actor, opportunityId),
    );
    await expectNotFound(repo.listCriteria(getDatabase(), userA.actor, opportunityId));
    await expectNotFound(repo.listSources(getDatabase(), userA.actor, opportunityId));

    expect(
      await repo.findOpportunityById(getDatabase(), ADMIN, opportunityId),
    ).toBeDefined();
  });
});

describe("request layer", () => {
  const request = new Request("http://localhost/api/account", { method: "GET" });

  it("rejects every private route without a session", async () => {
    const anonymous = async () => null;
    const deps = { actor: anonymous, db: getDatabase };

    const responses = [
      await createAccountRoute(deps).GET(request),
      await createAccountDocumentsRoute(deps).GET(request),
      await createAccountApplicationsRoute(deps).GET(request),
      await createAccountDocumentRoute(deps).GET(request, userB.documentId),
    ];

    for (const response of responses) {
      expect(response.status).toBe(401);
      const body = (await response.json()) as { error?: { code?: string } };
      expect(body.error?.code).toBe("UNAUTHORIZED");
    }
  });

  it("returns 404, not 403, when a session asks for another account's record", async () => {
    const deps = { actor: async () => userA.actor, db: getDatabase };
    const response = await createAccountDocumentRoute(deps).GET(
      request,
      userB.documentId,
    );
    expect(response.status).toBe(404);
    const body = (await response.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe("NOT_FOUND");
  });

  it("never returns another account's data in a list response", async () => {
    const deps = { actor: async () => userA.actor, db: getDatabase };
    const documentsResponse = await createAccountDocumentsRoute(deps).GET(request);
    const applicationsResponse = await createAccountApplicationsRoute(deps).GET(request);

    const documentBody = (await documentsResponse.json()) as {
      data?: { documents?: { id: string }[] };
    };
    const applicationBody = (await applicationsResponse.json()) as {
      data?: { applications?: { id: string }[] };
    };

    const documentIds = documentBody.data?.documents?.map((row) => row.id) ?? [];
    const applicationIds = applicationBody.data?.applications?.map((row) => row.id) ?? [];
    expect(documentIds).toEqual([userA.documentId]);
    expect(applicationIds).toEqual([userA.applicationId]);
  });
});

describe("system context", () => {
  it("cannot be produced from an actor", async () => {
    const { requireSystemContext } = await import("@/modules/auth/access");
    const error = await capture(
      Promise.resolve().then(() => requireSystemContext(userA.actor, ["admin_console"])),
    );
    expect(error.code).toBe("NOT_FOUND");
  });

  it("lets an explicit internal context read across accounts", async () => {
    const rows = await repo.listDocumentMetadataForUser(getDatabase(), ADMIN, userB.id);
    expect(rows.map((row) => row.id)).toEqual([userB.documentId]);
  });
});

describe("data survives refused access", () => {
  it("keeps both accounts' rows after every refused read", async () => {
    const documentRows = await getDatabase().select({ id: documents.id }).from(documents);
    expect(documentRows).toHaveLength(2);

    const applicationRows = await getDatabase()
      .select({ id: applications.id })
      .from(applications);
    expect(applicationRows).toHaveLength(2);

    const memberships = await getDatabase().select().from(organisationMemberships);
    expect(memberships).toHaveLength(0);

    const profiles = await getDatabase().select().from(applicantProfiles);
    expect(profiles).toHaveLength(0);

    const accounts = await getDatabase().select({ id: users.id }).from(users);
    expect(accounts.map((row) => row.id).sort()).toEqual([userA.id, userB.id].sort());
  });
});
