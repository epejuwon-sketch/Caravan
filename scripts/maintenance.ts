/* eslint-disable no-console -- this is a command-line tool, its output is the interface */
/**
 * Runs CARAVAN's scheduled upkeep from an operator's scheduler.
 *
 *   npm run maintenance:run -- [--dry-run] [--batch 500]
 *
 * Steps expire lapsed deadlines and verification dates, expire stale integration
 * proposals and purge expired sessions, one-time tokens, replay guards and rate
 * limit buckets. Each run is bounded, idempotent and recorded in the audit log as
 * a system event, so a scheduler can call it as often as it likes.
 */
import { closeDb, getDb, isDatabaseConfigured } from '../src/server/db/client';
import { runMaintenance } from '../src/modules/operations/maintenance';

function flagValue(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const batchArg = Number(flagValue(args, '--batch') ?? 200);
  const batchSize = Number.isFinite(batchArg) ? batchArg : 200;

  if (!isDatabaseConfigured()) {
    console.error('DATABASE_URL is not set, so maintenance cannot run.');
    process.exitCode = 1;
    return;
  }

  const report = await runMaintenance(getDb(), { dryRun, batchSize });
  const prefix = report.dryRun ? '[dry-run] ' : '';
  console.log(`${prefix}maintenance at ${report.ranAt}`);
  for (const step of report.steps) {
    const state = step.failed ? `FAILED: ${step.error ?? 'unknown error'}` : `${step.affected}`;
    console.log(`  ${step.name.padEnd(38)} ${state}`);
  }
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(() => closeDb());
