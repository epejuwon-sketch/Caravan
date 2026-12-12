import { getDb, isDatabaseConfigured } from './client';
import { runMigrations } from './migrate';

async function main(): Promise<void> {
  if (!isDatabaseConfigured()) {
    console.error('DATABASE_URL is not set. Copy .env.example to .env.local and configure it.');
    process.exitCode = 1;
    return;
  }

  const db = getDb();
  await runMigrations(db);
  console.log('Migrations applied.');
}

main().catch((error: unknown) => {
  console.error('Migration failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
