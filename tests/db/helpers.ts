import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres, { type Sql } from "postgres";

import * as schema from "@/modules/database/schema";

export function adminUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL is required for database tests.");
  return url;
}

export interface TestConnection {
  readonly client: Sql;
  readonly db: PostgresJsDatabase<typeof schema>;
}

export function createConnection(url: string): TestConnection {
  const client = postgres(url, {
    max: 2,
    prepare: false,
    onnotice: () => undefined,
  });
  return { client, db: drizzle(client, { schema }) };
}

export interface TempDatabase {
  readonly name: string;
  readonly url: string;
  drop(): Promise<void>;
}

function shortId(): string {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1_000_000).toString(36)}`;
}

/** Creates an isolated database so migration tests never touch shared data. */
export async function createTempDatabase(): Promise<TempDatabase> {
  const name = `caravan_tmp_${shortId()}`;
  const admin = postgres(adminUrl(), {
    max: 1,
    prepare: false,
    onnotice: () => undefined,
  });

  try {
    await admin.unsafe(`create database "${name}"`);
  } finally {
    await admin.end({ timeout: 5 });
  }

  const url = new URL(adminUrl());
  url.pathname = `/${name}`;

  return {
    name,
    url: url.toString(),
    async drop(): Promise<void> {
      const cleanup = postgres(adminUrl(), {
        max: 1,
        prepare: false,
        onnotice: () => undefined,
      });
      try {
        await cleanup.unsafe(`drop database if exists "${name}" with (force)`);
      } finally {
        await cleanup.end({ timeout: 5 });
      }
    },
  };
}
