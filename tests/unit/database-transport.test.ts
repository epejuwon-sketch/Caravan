import { afterEach, describe, expect, it } from "vitest";

import {
  databaseTransportAcknowledged,
  databaseTransportSecurity,
  resetEnvCache,
} from "@/modules/config/env";

const original = {
  DATABASE_URL: process.env.DATABASE_URL,
  DATABASE_ALLOW_INSECURE: process.env.DATABASE_ALLOW_INSECURE,
};

afterEach(() => {
  if (original.DATABASE_URL === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = original.DATABASE_URL;
  if (original.DATABASE_ALLOW_INSECURE === undefined)
    delete process.env.DATABASE_ALLOW_INSECURE;
  else process.env.DATABASE_ALLOW_INSECURE = original.DATABASE_ALLOW_INSECURE;
  resetEnvCache();
});

describe("database transport security", () => {
  it("accepts sslmode=require", () => {
    process.env.DATABASE_URL =
      "postgresql://u:p@db.example.com:5432/caravan?sslmode=require";
    resetEnvCache();
    expect(databaseTransportSecurity()).toBe("TLS");
  });

  it("accepts certificate verification modes", () => {
    process.env.DATABASE_URL =
      "postgresql://u:p@db.example.com:5432/caravan?sslmode=verify-full";
    resetEnvCache();
    expect(databaseTransportSecurity()).toBe("TLS");
  });

  it("reports a connection without sslmode as insecure", () => {
    process.env.DATABASE_URL = "postgresql://u:p@db.example.com:5432/caravan";
    resetEnvCache();
    expect(databaseTransportSecurity()).toBe("INSECURE");
  });

  it("reports sslmode=disable as insecure", () => {
    process.env.DATABASE_URL = "postgresql://u:p@localhost:5432/caravan?sslmode=disable";
    resetEnvCache();
    expect(databaseTransportSecurity()).toBe("INSECURE");
  });

  it("never calls an unencrypted connection TLS, even when it is acknowledged", () => {
    process.env.DATABASE_URL = "postgresql://u:p@localhost:5432/caravan";
    process.env.DATABASE_ALLOW_INSECURE = "true";
    resetEnvCache();
    expect(databaseTransportSecurity()).toBe("INSECURE");
    expect(databaseTransportAcknowledged()).toBe(true);
  });

  it("does not acknowledge an unencrypted connection by default", () => {
    process.env.DATABASE_URL = "postgresql://u:p@localhost:5432/caravan";
    delete process.env.DATABASE_ALLOW_INSECURE;
    resetEnvCache();
    expect(databaseTransportAcknowledged()).toBe(false);
  });

  it("reports a missing database URL", () => {
    delete process.env.DATABASE_URL;
    resetEnvCache();
    expect(databaseTransportSecurity()).toBe("NOT_CONFIGURED");
  });
});
