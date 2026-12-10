import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import * as schema from '@/server/db/schema';
import { seedReferenceData } from '@/server/db/seed';
import type { AppDatabase } from '@/server/db/types';

/** Real PostgreSQL (PGlite) with the project migrations and reference data applied. */
export async function createTestDatabase(): Promise<{ client: PGlite; db: AppDatabase }> {
  const client = new PGlite();
  const db = drizzle(client, { schema }) as unknown as AppDatabase;

  await migrate(db as never, { migrationsFolder: path.join(process.cwd(), 'drizzle') });
  await seedReferenceData(db);

  return { client, db };
}
