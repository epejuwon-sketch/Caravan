/* eslint-disable no-console -- this is a command-line tool, its output is the interface */
/**
 * Grants platform owner access to an existing account.
 *
 * Owner access is deliberately not available from the web application: this is
 * the explicit, audited process required by docs/SECURITY.md. The account must
 * already exist, so this cannot create an account with a guessed password.
 *
 * Usage:
 *   npm run auth:bootstrap-owner -- owner@example.com
 *   npm run auth:bootstrap-owner -- owner@example.com --force   # allow a second owner
 */
import { eq, sql } from 'drizzle-orm';
import { closeDb, getDb, isDatabaseConfigured } from '../src/server/db/client';
import { users } from '../src/server/db/schema';
import { recordAuditEvent } from '../src/modules/audit/audit';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const email = args
    .find((arg) => !arg.startsWith('--'))
    ?.trim()
    .toLowerCase();
  const force = args.includes('--force');

  if (!email) {
    console.error('Usage: npm run auth:bootstrap-owner -- <email> [--force]');
    process.exitCode = 1;
    return;
  }
  if (!isDatabaseConfigured()) {
    console.error('DATABASE_URL is not configured, so no account can be promoted.');
    process.exitCode = 1;
    return;
  }

  const db = getDb();

  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      platformRole: users.platformRole,
      status: users.status,
    })
    .from(users)
    .where(sql`lower(${users.email}) = ${email}`)
    .limit(1);

  if (!user) {
    console.error(
      `No account exists for ${email}. Register the account in the application first, then run this command again.`,
    );
    process.exitCode = 1;
    return;
  }

  if (user.platformRole === 'owner') {
    console.log(`${user.email} is already a platform owner. Nothing changed.`);
    return;
  }

  const [existingOwners] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(users)
    .where(eq(users.platformRole, 'owner'));

  const ownerCount = Number(existingOwners?.total ?? 0);
  if (ownerCount > 0 && !force) {
    console.error(
      `A platform owner already exists (${ownerCount}). Re-run with --force to add another owner deliberately.`,
    );
    process.exitCode = 1;
    return;
  }

  await db
    .update(users)
    .set({ platformRole: 'owner', updatedAt: new Date() })
    .where(eq(users.id, user.id));

  await recordAuditEvent(db, {
    actorType: 'system',
    action: 'identity.platform_owner_bootstrapped',
    entityType: 'user',
    entityId: user.id,
    metadata: { via: 'cli', previousRole: user.platformRole, existingOwners: ownerCount },
  });

  console.log(`${user.email} is now a platform owner. The change was written to audit_events.`);
}

main()
  .catch((error) => {
    console.error('Bootstrap failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });
