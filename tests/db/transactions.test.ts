import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { getDatabase, getSqlClient } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import { schemaMetadata } from "@/modules/database/schema";
import { withTransaction } from "@/modules/database/transactions";

beforeAll(async () => {
  await runMigrations(getDatabase());
});

beforeEach(async () => {
  await getSqlClient().unsafe("truncate table schema_metadata_history, schema_metadata");
});

describe("withTransaction", () => {
  it("commits work when the callback succeeds", async () => {
    const db = getDatabase();

    await withTransaction(db, async (tx) => {
      await tx.insert(schemaMetadata).values({ key: "tx.commit", value: "1" });
    });

    const rows = await db
      .select()
      .from(schemaMetadata)
      .where(eq(schemaMetadata.key, "tx.commit"));
    expect(rows).toHaveLength(1);
  });

  it("rolls back everything when the callback throws", async () => {
    const db = getDatabase();

    await expect(
      withTransaction(db, async (tx) => {
        await tx.insert(schemaMetadata).values({ key: "tx.rollback", value: "1" });
        throw new Error("forced failure");
      }),
    ).rejects.toThrow("forced failure");

    const rows = await db
      .select()
      .from(schemaMetadata)
      .where(eq(schemaMetadata.key, "tx.rollback"));
    expect(rows).toHaveLength(0);
  });

  it("returns the callback result", async () => {
    const db = getDatabase();
    const result = await withTransaction(db, async (tx) => {
      const inserted = await tx
        .insert(schemaMetadata)
        .values({ key: "tx.result", value: "42" })
        .returning();
      return inserted[0]?.value;
    });

    expect(result).toBe("42");
  });
});
