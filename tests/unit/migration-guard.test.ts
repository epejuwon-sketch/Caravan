import { describe, expect, it } from "vitest";

import {
  assertMigrationAllowed,
  MigrationGuardError,
} from "@/modules/database/migrations";

describe("assertMigrationAllowed", () => {
  it("allows migration outside production", () => {
    expect(() =>
      assertMigrationAllowed({ nodeEnv: "development", allowProductionMigration: false }),
    ).not.toThrow();
  });

  it("refuses production without the explicit flag", () => {
    expect(() =>
      assertMigrationAllowed({ nodeEnv: "production", allowProductionMigration: false }),
    ).toThrow(MigrationGuardError);
  });

  it("allows production with the explicit flag", () => {
    expect(() =>
      assertMigrationAllowed({ nodeEnv: "production", allowProductionMigration: true }),
    ).not.toThrow();
  });

  it("explains how to proceed", () => {
    expect(() =>
      assertMigrationAllowed({ nodeEnv: "production", allowProductionMigration: false }),
    ).toThrow(/ALLOW_PROD_MIGRATION=true/);
  });
});
