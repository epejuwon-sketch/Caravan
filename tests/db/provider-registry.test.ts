import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { getDatabase } from "@/modules/database/client";
import { postgresErrorCode } from "@/modules/database/errors";
import { runMigrations } from "@/modules/database/migrations";
import * as repo from "@/modules/database/repositories";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import { fundingProviders } from "@/modules/database/schema";
import { seedReferenceData } from "@/modules/database/seed/reference-data";

import {
  actorFor,
  captureError,
  makeProvider,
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

describe("provider registry", () => {
  it("stores a provider with a normalised name and an active status", async () => {
    const provider = await makeProvider({
      slug: "acme-foundation",
      officialName: "Acme  Foundation, Ltd.",
    });

    expect(provider.status).toBe("active");
    expect(provider.verificationStatus).toBe("unverified");
    expect(provider.normalisedName).toBe("acmefoundationltd");
  });

  it("rejects a stored normalised name that does not match the official name", async () => {
    const error = await captureError(
      getDatabase()
        .insert(fundingProviders)
        .values({
          slug: "bad-normalisation",
          officialName: "Bad Normalisation",
          normalisedName: "something-else",
          displayName: "Bad Normalisation",
          providerTypeSlug: "foundation",
          officialWebsiteUrl: "https://example.com",
        })
        .returning(),
    );

    expect(postgresErrorCode(error)).toBe("23514");
  });

  it("finds likely duplicates without merging them", async () => {
    await makeProvider({ slug: "acme-one", officialName: "Acme Foundation" });
    await makeProvider({ slug: "acme-two", officialName: "ACME-Foundation" });

    const duplicates = await repo.findProviderDuplicates(getDatabase(), SYSTEM, {
      officialName: "Acme  Foundation",
    });

    expect(duplicates).toHaveLength(2);
    expect(duplicates.map((row) => row.slug).sort()).toEqual(["acme-one", "acme-two"]);
  });

  it("falls back to the official website when the names differ", async () => {
    await makeProvider({
      slug: "site-one",
      officialName: "First Name",
      website: "https://shared.example.org",
    });

    const duplicates = await repo.findProviderDuplicates(getDatabase(), SYSTEM, {
      officialName: "Different Name",
      officialWebsiteUrl: "https://shared.example.org",
    });

    expect(duplicates).toHaveLength(1);
  });

  it("updates the name, recomputes the normalised form, and archives with a timestamp", async () => {
    const provider = await makeProvider({ officialName: "Original Funder" });

    const renamed = await repo.updateProvider(getDatabase(), SYSTEM, provider.id, {
      officialName: "Renamed Funder",
    });
    expect(renamed.officialName).toBe("Renamed Funder");
    expect(renamed.normalisedName).toBe("renamedfunder");

    const archived = await repo.updateProvider(getDatabase(), SYSTEM, provider.id, {
      status: "archived",
    });
    expect(archived.status).toBe("archived");
    expect(archived.archivedAt).toBeInstanceOf(Date);
  });

  it("refuses to mark a provider as its own duplicate", async () => {
    const provider = await makeProvider();
    const error = await captureError(
      repo.updateProvider(getDatabase(), SYSTEM, provider.id, {
        duplicateOfProviderId: provider.id,
      }),
    );
    expect(postgresErrorCode(error)).toBe("23514");
  });

  it("records provider source references once per URL", async () => {
    const provider = await makeProvider();
    const input = {
      providerId: provider.id,
      sourceUrl: "https://funder.example.com/about",
      sourceTitle: "About the funder",
      sourceType: "provider_page" as const,
      retrievedAt: new Date("2026-12-01T00:00:00Z"),
      lastCheckedAt: new Date("2026-12-02T00:00:00Z"),
    };

    await repo.addProviderSource(getDatabase(), SYSTEM, input);
    const duplicate = await captureError(
      repo.addProviderSource(getDatabase(), SYSTEM, input),
    );
    expect(postgresErrorCode(duplicate)).toBe("23505");

    const sources = await repo.listProviderSources(getDatabase(), SYSTEM, provider.id);
    expect(sources).toHaveLength(1);
    expect(sources[0]?.sourceType).toBe("provider_page");
  });

  it("requires an internal context for every provider read and write", async () => {
    const provider = await makeProvider();
    const user = actorFor(await makeUser("member@example.com"));

    expect(
      await captureError(
        repo.createProvider(getDatabase(), user, {
          slug: "blocked",
          officialName: "Blocked",
          providerTypeSlug: "foundation",
          officialWebsiteUrl: "https://example.com",
        }),
      ),
    ).not.toBeNull();

    expect(
      await captureError(repo.findProviderById(getDatabase(), user, provider.id)),
    ).not.toBeNull();
    expect(
      await captureError(repo.findProviderBySlug(getDatabase(), user, provider.slug)),
    ).not.toBeNull();
    expect(await captureError(repo.listProviders(getDatabase(), user))).not.toBeNull();
    expect(
      await captureError(repo.listProviderSources(getDatabase(), user, provider.id)),
    ).not.toBeNull();
    expect(
      await captureError(
        repo.findProviderDuplicates(getDatabase(), user, { officialName: "Test Funder" }),
      ),
    ).not.toBeNull();
  });

  it("refuses audit metadata that would leak a credential", async () => {
    const provider = await makeProvider();

    const error = await captureError(
      recordAuditEvent(getDatabase(), {
        eventType: "provider.updated",
        entityType: "funding_provider",
        entityId: provider.id,
        metadata: { apiKey: "should-not-be-stored" },
      }),
    );

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe("BAD_REQUEST");
  });

  it("filters the provider list by status and country", async () => {
    await makeProvider({ slug: "one", officialName: "One Funder" });
    const second = await makeProvider({ slug: "two", officialName: "Two Funder" });
    await repo.updateProvider(getDatabase(), SYSTEM, second.id, { status: "inactive" });

    const active = await repo.listProviders(getDatabase(), SYSTEM, {
      status: "active",
      countryCode: "NG",
    });
    expect(active.map((row) => row.slug)).toEqual(["one"]);

    const rows = await getDatabase()
      .select({ slug: fundingProviders.slug })
      .from(fundingProviders)
      .where(eq(fundingProviders.slug, "two"));
    expect(rows).toHaveLength(1);
  });
});
