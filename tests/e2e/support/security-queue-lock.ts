import type { Client } from 'pg';

/**
 * The OLAJI specs share one e2e database, and the "Process security queue"
 * button evaluates every pending event in it — including events another spec
 * has only half-inserted. Running both specs at once therefore produces
 * findings with the wrong count, or none at all.
 *
 * A Postgres advisory lock serialises just these specs: the rest of the suite
 * still runs in parallel.
 */
const LOCK_KEY = 918_273_645;

export async function lockSecurityQueue(client: Client, timeoutMs = 180_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const { rows } = await client.query<{ locked: boolean }>(
      'select pg_try_advisory_lock($1) as locked',
      [LOCK_KEY],
    );
    if (rows[0]?.locked) return;
    if (Date.now() > deadline) {
      throw new Error('Timed out waiting for the OLAJI security queue lock.');
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

export async function unlockSecurityQueue(client: Client): Promise<void> {
  await client.query('select pg_advisory_unlock($1)', [LOCK_KEY]);
}
