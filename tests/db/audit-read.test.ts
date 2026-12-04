import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { systemContext } from "@/modules/auth/access";
import {
  exportOrganisationAudit,
  exportPlatformAudit,
  listOrganisationAudit,
  listPlatformAudit,
} from "@/modules/audit/query";
import { getDatabase } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import * as repo from "@/modules/database/repositories";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import { createOrganisationForActor } from "@/modules/organisations/service";

import { makeReviewerAccount } from "./review-helpers";
import { actorFor, makeUser, truncateRegistry } from "./registry-helpers";

const ADMIN = systemContext("admin_console");

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
    return;
  }
  throw new Error(`Expected ${code}, but the call succeeded.`);
}

async function seedOrganisationEvent(email = "owner@example.com") {
  const ownerId = await makeUser(email);
  const actor = actorFor(ownerId);
  const organisation = await createOrganisationForActor(getDatabase(), actor, {
    legalName: "Audited Ltd",
    organisationTypeSlug: "startup",
    countryCode: "NG",
  });
  await recordAuditEvent(getDatabase(), {
    eventType: "organisation.profile_updated",
    entityType: "organisation",
    entityId: organisation.id,
    organisationId: organisation.id,
    actorType: "user",
    actorUserId: ownerId,
    metadata: { email: "someone@example.com", field: "displayName" },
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

describe("organisation audit reading", () => {
  it("shows the organisation's own events with metadata minimised", async () => {
    const { actor, organisation } = await seedOrganisationEvent();
    const page = await listOrganisationAudit(getDatabase(), actor, organisation.id);

    const updated = page.events.find(
      (event) => event.eventType === "organisation.profile_updated",
    );
    expect(updated?.metadata.email).toBe("[redacted]");
    expect(updated?.metadata.field).toBe("displayName");
  });

  it("refuses a plain member and hides another organisation", async () => {
    const { organisation } = await seedOrganisationEvent();
    const memberId = await makeUser("member@example.com");
    await repo.addMembership(getDatabase(), ADMIN, {
      organisationId: organisation.id,
      userId: memberId,
      role: "member",
      status: "active",
    });
    await expectCode(
      listOrganisationAudit(getDatabase(), actorFor(memberId), organisation.id),
      "FORBIDDEN",
    );

    const outsider = actorFor(await makeUser("outsider@example.com"));
    await expectCode(
      listOrganisationAudit(getDatabase(), outsider, organisation.id),
      "NOT_FOUND",
    );
  });

  it("exports the organisation trail as CSV", async () => {
    const { actor, organisation } = await seedOrganisationEvent("exporter@example.com");
    const exported = await exportOrganisationAudit(getDatabase(), actor, organisation.id);
    expect(exported.contentType).toBe("text/csv");
    expect(exported.body).toContain("organisation.profile_updated");
    expect(exported.body).not.toContain("someone@example.com");
  });
});

describe("platform audit reading", () => {
  it("requires audit.read", async () => {
    const { actor } = await makeReviewerAccount("no-audit@example.com", [
      "application.review",
    ]);
    await expectCode(listPlatformAudit(getDatabase(), actor), "FORBIDDEN");
  });

  it("returns events across organisations", async () => {
    await seedOrganisationEvent("one@example.com");
    const { actor } = await makeReviewerAccount("auditor@example.com", [
      "audit.read",
      "data.export",
    ]);
    const page = await listPlatformAudit(getDatabase(), actor, {
      eventType: "organisation.profile_updated",
    });
    expect(page.events).toHaveLength(1);
  });

  it("requires data.export in addition to audit.read for an export", async () => {
    await seedOrganisationEvent("export-blocked@example.com");
    const reader = await makeReviewerAccount("reader@example.com", ["audit.read"]);
    await expectCode(exportPlatformAudit(getDatabase(), reader.actor), "FORBIDDEN");

    const exporter = await makeReviewerAccount("exporter@example.com", [
      "audit.read",
      "data.export",
    ]);
    const exported = await exportPlatformAudit(getDatabase(), exporter.actor);
    expect(exported.filename).toBe("caravan-audit-platform.csv");
    expect(exported.body.split("\n").length).toBeGreaterThan(1);
  });
});
