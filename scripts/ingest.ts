/* eslint-disable no-console -- this is a command-line tool, its output is the interface */
/**
 * Runs due funding sources from a scheduler.
 *
 * CARAVAN has no background worker, so retrieval is invoked by an operator's
 * cron, systemd timer or platform scheduler:
 *
 *   npm run ingest:run -- ops@example.com [--limit 5] [--source <id>] [--dry-run]
 *
 * The operator account must already hold the platform ingestion permission, so
 * scheduled retrieval is attributable to a real person and every job is audited.
 */
import { eq, sql } from 'drizzle-orm';
import { closeDb, getDb, isDatabaseConfigured } from '../src/server/db/client';
import { opportunitySources, organisationMembers, users } from '../src/server/db/schema';
import { enqueueJob, listDueSources, runJob } from '../src/modules/ingestion/jobs';
import { canPlatform, type Actor } from '../src/modules/identity/permissions';

function flagValue(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const email = args
    .find((arg) => !arg.startsWith('--'))
    ?.trim()
    .toLowerCase();
  const dryRun = args.includes('--dry-run');
  const limitArg = Number(flagValue(args, '--limit') ?? 5);
  const limit = Number.isFinite(limitArg) ? Math.min(Math.max(Math.trunc(limitArg), 1), 25) : 5;
  const sourceId = flagValue(args, '--source');

  if (!email) {
    console.error(
      'Usage: npm run ingest:run -- <operator-email> [--limit 5] [--source <id>] [--dry-run]',
    );
    process.exitCode = 1;
    return;
  }

  if (!isDatabaseConfigured()) {
    console.error('DATABASE_URL is not set, so no source can be retrieved.');
    process.exitCode = 1;
    return;
  }

  const db = getDb();

  const [user] = await db
    .select({ id: users.id, platformRole: users.platformRole, status: users.status })
    .from(users)
    .where(sql`lower(${users.email}) = ${email}`)
    .limit(1);

  if (!user || user.status !== 'active') {
    console.error(`No active account found for ${email}.`);
    process.exitCode = 1;
    return;
  }

  if (!canPlatform(user.platformRole, 'platform.ingestion.run')) {
    console.error(`${email} does not hold the platform ingestion permission.`);
    process.exitCode = 1;
    return;
  }

  const memberships = await db
    .select({
      organisationId: organisationMembers.organisationId,
      role: organisationMembers.role,
      status: organisationMembers.status,
    })
    .from(organisationMembers)
    .where(eq(organisationMembers.userId, user.id));

  const actor: Actor = {
    userId: user.id,
    platformRole: user.platformRole,
    memberships,
  };

  const targets = sourceId
    ? await db
        .select({
          id: opportunitySources.id,
          name: opportunitySources.name,
          url: opportunitySources.url,
          accessMethod: opportunitySources.accessMethod,
          lastAttemptAt: opportunitySources.lastAttemptAt,
          minIntervalMinutes: opportunitySources.minIntervalMinutes,
        })
        .from(opportunitySources)
        .where(eq(opportunitySources.id, sourceId))
        .limit(1)
    : await listDueSources(db, { limit });

  if (targets.length === 0) {
    console.log('No sources are due.');
    return;
  }

  if (dryRun) {
    for (const target of targets) {
      console.log(`[dry-run] ${target.name} — ${target.url}`);
    }
    return;
  }

  let failed = 0;
  let queued = 0;

  for (const target of targets) {
    const enqueued = await enqueueJob(db, {
      actor,
      sourceId: target.id,
      trigger: 'scheduled',
      ignoreInterval: Boolean(sourceId),
    });

    if (!enqueued.ok) {
      console.log(`skipped ${target.name}: ${enqueued.message}`);
      continue;
    }

    const summary = await runJob(db, { actor, jobId: enqueued.jobId });

    if ('ok' in summary) {
      failed += 1;
      console.log(`failed  ${target.name}: ${summary.message}`);
      continue;
    }

    if (summary.outcome === 'failed' || summary.outcome === 'blocked') {
      failed += 1;
      console.log(`failed  ${target.name}: ${summary.error ?? 'retrieval failed'}`);
      continue;
    }

    queued += summary.recordsCreated;
    console.log(
      `ok      ${target.name}: ${summary.recordsFound} found, ${summary.recordsCreated} queued, ${summary.recordsDuplicate} possible duplicates, ${summary.recordsSkipped} skipped`,
    );
  }

  console.log(
    `Done: ${targets.length} source(s), ${queued} record(s) queued for review, ${failed} failed.`,
  );
  if (failed > 0) process.exitCode = 1;
}

main()
  .catch((error: unknown) => {
    console.error('Ingestion run failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => {
    closeDb();
  });
