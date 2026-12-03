import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { getDatabase, getSqlClient } from "@/modules/database/client";
import { postgresErrorCode, toAppErrorFromDatabase } from "@/modules/database/errors";
import { runMigrations } from "@/modules/database/migrations";
import { schemaMetadata, schemaMetadataHistory } from "@/modules/database/schema";

async function captureError(operation: Promise<unknown>): Promise<unknown> {
  try {
    await operation;
    return null;
  } catch (error) {
    return error;
  }
}

beforeAll(async () => {
  await runMigrations(getDatabase());
});

beforeEach(async () => {
  await getSqlClient().unsafe("truncate table schema_metadata_history, schema_metadata");
});

describe("schema_metadata constraints", () => {
  it("stores a valid row and applies defaults", async () => {
    const db = getDatabase();
    await db.insert(schemaMetadata).values({ key: "app.schema_version", value: "0.1.0" });

    const rows = await db.select().from(schemaMetadata);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.updatedAt).toBeInstanceOf(Date);
  });

  it("rejects duplicate keys with a unique violation", async () => {
    const db = getDatabase();
    await db.insert(schemaMetadata).values({ key: "dup.key", value: "1" });

    const error = await captureError(
      db.insert(schemaMetadata).values({ key: "dup.key", value: "2" }),
    );

    expect(postgresErrorCode(error)).toBe("23505");
    expect(toAppErrorFromDatabase(error).status).toBe(409);
  });

  it("rejects keys that violate the format check", async () => {
    const db = getDatabase();
    const error = await captureError(
      db.insert(schemaMetadata).values({ key: "Bad Key!", value: "1" }),
    );

    expect(postgresErrorCode(error)).toBe("23514");
    expect(toAppErrorFromDatabase(error).status).toBe(400);
  });

  it("rejects blank values", async () => {
    const db = getDatabase();
    const error = await captureError(
      db.insert(schemaMetadata).values({ key: "blank.value", value: "   " }),
    );

    expect(postgresErrorCode(error)).toBe("23514");
  });

  it("rejects values longer than the key column allows", async () => {
    const db = getDatabase();
    const error = await captureError(
      db.insert(schemaMetadata).values({ key: "k".repeat(65), value: "1" }),
    );

    expect(error).not.toBeNull();
  });
});

describe("schema_metadata_history constraints", () => {
  it("rejects history for a key that does not exist", async () => {
    const db = getDatabase();
    const error = await captureError(
      db.insert(schemaMetadataHistory).values({ key: "missing.key", newValue: "1" }),
    );

    expect(postgresErrorCode(error)).toBe("23503");
    expect(toAppErrorFromDatabase(error).status).toBe(400);
  });

  it("cascades history rows when the parent is deleted", async () => {
    const db = getDatabase();
    await db.insert(schemaMetadata).values({ key: "parent.key", value: "1" });
    await db.insert(schemaMetadataHistory).values({ key: "parent.key", newValue: "2" });

    const before = await db.select().from(schemaMetadataHistory);
    expect(before).toHaveLength(1);

    await getSqlClient().unsafe("delete from schema_metadata where key = 'parent.key'");

    const after = await db.select().from(schemaMetadataHistory);
    expect(after).toHaveLength(0);
  });

  it("defaults changed_by to system", async () => {
    const db = getDatabase();
    await db.insert(schemaMetadata).values({ key: "audit.key", value: "1" });
    await db.insert(schemaMetadataHistory).values({ key: "audit.key", newValue: "2" });

    const rows = await db.select().from(schemaMetadataHistory);
    expect(rows[0]?.changedBy).toBe("system");
  });
});
