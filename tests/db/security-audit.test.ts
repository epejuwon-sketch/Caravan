import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { getDatabase } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import * as repo from "@/modules/database/repositories";
import {
  auditEvents,
  fundingProviders,
  opportunitySources,
  users,
} from "@/modules/database/schema";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import { requireSystemContext, systemContext } from "@/modules/auth/access";
import {
  acceptOpportunitySource,
  rejectOpportunitySource,
} from "@/modules/opportunities/service";

import {
  actorFor,
  captureError,
  makeDraft,
  makeProvider,
  makePublishedOpportunity,
  makeReviewer,
  makeUser,
  SYSTEM,
  truncateRegistry,
} from "./registry-helpers";

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
});

/** A request body cannot carry a symbol, so a JSON-shaped object is the attack. */
function forgedContext(purpose = "admin_console") {
  return JSON.parse(JSON.stringify({ kind: "system", purpose })) as never;
}

describe("forged system contexts", () => {
  it("rejects a JSON-shaped object that claims to be internal", () => {
    const error = (() => {
      try {
        requireSystemContext(forgedContext(), ["admin_console"]);
        return null;
      } catch (caught) {
        return caught as AppError;
      }
    })();

    expect(error).toBeInstanceOf(AppError);
    expect(error?.code).toBe("NOT_FOUND");
  });

  it("rejects a forged context on a privileged write", async () => {
    const error = (await captureError(
      repo.createProvider(getDatabase(), forgedContext(), {
        slug: "forged-funder",
        officialName: "Forged Funder",
        providerTypeSlug: "foundation",
        officialWebsiteUrl: "https://forged.example.com",
      }),
    )) as AppError;

    expect(error).toBeInstanceOf(AppError);
    expect(error.code).toBe("NOT_FOUND");

    const rows = await getDatabase()
      .select({ id: fundingProviders.id })
      .from(fundingProviders)
      .where(eq(fundingProviders.slug, "forged-funder"));
    expect(rows).toHaveLength(0);
  });

  it("rejects a forged context on the publication transition", async () => {
    const provider = await makeProvider();
    const reviewerId = await makeUser("reviewer@example.com");
    const draft = await makeDraft({ providerId: provider.id });

    const error = (await captureError(
      repo.transitionOpportunityStatus(getDatabase(), forgedContext(), {
        opportunityId: draft.id,
        toStatus: "pending_review",
        actorType: "user",
        actorUserId: reviewerId,
      }),
    )) as AppError;

    expect(error).toBeInstanceOf(AppError);
    expect(error.code).toBe("NOT_FOUND");
  });
});

describe("reviewer eligibility", () => {
  it("refuses a reviewer whose account is suspended", async () => {
    const provider = await makeProvider();
    const reviewerId = await makeUser("suspended@example.com");
    await getDatabase()
      .update(users)
      .set({ status: "suspended" })
      .where(eq(users.id, reviewerId));

    const draft = await makeDraft({ providerId: provider.id });
    const source = await repo.addSource(getDatabase(), SYSTEM, {
      opportunityId: draft.id,
      sourceUrl: "https://funder.example.com/grant",
      sourceTitle: "Official page",
      sourceType: "provider_page",
    });

    const error = (await captureError(
      repo.acceptSource(getDatabase(), SYSTEM, {
        sourceId: source.id,
        reviewerUserId: reviewerId,
      }),
    )) as AppError;

    expect(error).toBeInstanceOf(AppError);
    expect(error.code).toBe("NOT_FOUND");
  });

  it("refuses a reviewer whose email was never verified", async () => {
    const provider = await makeProvider();
    const reviewerId = await makeUser("unverified@example.com");

    const draft = await makeDraft({ providerId: provider.id });
    const source = await repo.addSource(getDatabase(), SYSTEM, {
      opportunityId: draft.id,
      sourceUrl: "https://funder.example.com/grant",
      sourceTitle: "Official page",
      sourceType: "provider_page",
    });

    const error = (await captureError(
      repo.acceptSource(getDatabase(), SYSTEM, {
        sourceId: source.id,
        reviewerUserId: reviewerId,
      }),
    )) as AppError;

    expect(error).toBeInstanceOf(AppError);
    expect(error.code).toBe("BAD_REQUEST");
  });

  it("refuses an unknown reviewer id with an application error, not a driver error", async () => {
    const provider = await makeProvider();
    const draft = await makeDraft({ providerId: provider.id });
    const source = await repo.addSource(getDatabase(), SYSTEM, {
      opportunityId: draft.id,
      sourceUrl: "https://funder.example.com/grant",
      sourceTitle: "Official page",
      sourceType: "provider_page",
    });

    const error = (await captureError(
      repo.acceptSource(getDatabase(), SYSTEM, {
        sourceId: source.id,
        reviewerUserId: "00000000-0000-0000-0000-000000000000",
      }),
    )) as AppError;

    expect(error).toBeInstanceOf(AppError);
    expect(error.code).toBe("NOT_FOUND");
  });

  it("keeps the source unaccepted after every refused reviewer", async () => {
    const provider = await makeProvider();
    const reviewerId = await makeUser("suspended@example.com");
    await getDatabase()
      .update(users)
      .set({ status: "suspended" })
      .where(eq(users.id, reviewerId));

    const draft = await makeDraft({ providerId: provider.id });
    const source = await repo.addSource(getDatabase(), SYSTEM, {
      opportunityId: draft.id,
      sourceUrl: "https://funder.example.com/grant",
      sourceTitle: "Official page",
      sourceType: "provider_page",
    });

    await captureError(
      repo.acceptSource(getDatabase(), SYSTEM, {
        sourceId: source.id,
        reviewerUserId: reviewerId,
      }),
    );

    const [row] = await getDatabase()
      .select()
      .from(opportunitySources)
      .where(eq(opportunitySources.id, source.id));
    expect(row?.status).toBe("pending");
    expect(row?.reviewerUserId).toBeNull();
  });
});

describe("purpose separation", () => {
  it("refuses a background job the right to accept a source", async () => {
    const provider = await makeProvider();
    const reviewerId = await makeReviewer("jobs@example.com");
    const draft = await makeDraft({ providerId: provider.id });
    const source = await repo.addSource(getDatabase(), SYSTEM, {
      opportunityId: draft.id,
      sourceUrl: "https://funder.example.com/grant",
      sourceTitle: "Official page",
      sourceType: "provider_page",
    });

    const error = (await captureError(
      repo.acceptSource(getDatabase(), systemContext("background_job"), {
        sourceId: source.id,
        reviewerUserId: reviewerId,
      }),
    )) as AppError;

    expect(error).toBeInstanceOf(AppError);
    expect(error.code).toBe("NOT_FOUND");
  });
});

describe("source acceptance audit trail", () => {
  it("records who accepted a source", async () => {
    const provider = await makeProvider();
    const reviewerId = await makeReviewer("reviewer@example.com");
    const draft = await makeDraft({ providerId: provider.id });
    const source = await repo.addSource(getDatabase(), SYSTEM, {
      opportunityId: draft.id,
      sourceUrl: "https://funder.example.com/grant",
      sourceTitle: "Official page",
      sourceType: "provider_page",
    });

    await acceptOpportunitySource(getDatabase(), SYSTEM, {
      sourceId: source.id,
      reviewerUserId: reviewerId,
      note: "Checked on the funder's site.",
    });

    const events = await getDatabase()
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.eventType, "opportunity.source_accepted"));

    expect(events).toHaveLength(1);
    expect(events[0]?.actorUserId).toBe(reviewerId);
    expect(events[0]?.entityId).toBe(draft.id);
  });

  it("records a rejection", async () => {
    const provider = await makeProvider();
    const reviewerId = await makeReviewer("reviewer@example.com");
    const draft = await makeDraft({ providerId: provider.id });
    const source = await repo.addSource(getDatabase(), SYSTEM, {
      opportunityId: draft.id,
      sourceUrl: "https://aggregator.example.com/grant",
      sourceTitle: "Aggregator page",
      sourceType: "other",
    });

    await rejectOpportunitySource(getDatabase(), SYSTEM, {
      sourceId: source.id,
      reviewerUserId: reviewerId,
      note: "Not the primary source.",
    });

    const events = await getDatabase()
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.eventType, "opportunity.source_rejected"));

    expect(events).toHaveLength(1);
    expect(events[0]?.actorUserId).toBe(reviewerId);
  });
});

describe("evidence reads for a signed-in user", () => {
  it("refuses the full source row, which carries the reviewer identity", async () => {
    const { opportunity, reviewerId } = await makePublishedOpportunity();
    const user = actorFor(await makeUser("member@example.com"));

    const error = (await captureError(
      repo.listSources(getDatabase(), user, opportunity.id),
    )) as AppError;

    expect(error).toBeInstanceOf(AppError);
    expect(error.code).toBe("NOT_FOUND");
    expect(reviewerId).not.toBe(user.userId);
  });

  it("refuses source checks and evidence claims to a signed-in user", async () => {
    const { opportunity } = await makePublishedOpportunity();
    const user = actorFor(await makeUser("member@example.com"));
    const [source] = await repo.listSources(getDatabase(), SYSTEM, opportunity.id);

    await expect(
      captureError(repo.listSourceChecks(getDatabase(), user, source!.id)),
    ).resolves.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      captureError(repo.listEvidenceClaims(getDatabase(), user, opportunity.id)),
    ).resolves.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("provider lifecycle integrity", () => {
  it("refuses a new opportunity under an archived provider", async () => {
    const provider = await makeProvider();
    await repo.updateProvider(getDatabase(), SYSTEM, provider.id, { status: "archived" });

    const error = (await captureError(
      repo.createOpportunity(getDatabase(), SYSTEM, {
        slug: "orphaned-grant",
        title: "Orphaned grant",
        summary: "A grant from a retired funder.",
        description: "A grant from a retired funder.",
        providerId: provider.id,
        opportunityType: "grant",
      }),
    )) as AppError;

    expect(error).toBeInstanceOf(AppError);
    expect(error.code).toBe("CONFLICT");
  });

  it("clears the archive timestamp when a provider is reactivated", async () => {
    const provider = await makeProvider();
    const archived = await repo.updateProvider(getDatabase(), SYSTEM, provider.id, {
      status: "archived",
    });
    expect(archived.archivedAt).not.toBeNull();

    const restored = await repo.updateProvider(getDatabase(), SYSTEM, provider.id, {
      status: "active",
    });
    expect(restored.archivedAt).toBeNull();
  });

  it("keeps the first archive timestamp when archiving twice", async () => {
    const provider = await makeProvider();
    const first = await repo.updateProvider(getDatabase(), SYSTEM, provider.id, {
      status: "archived",
    });
    const second = await repo.updateProvider(getDatabase(), SYSTEM, provider.id, {
      status: "archived",
    });

    expect(second.archivedAt?.getTime()).toBe(first.archivedAt?.getTime());
  });
});
