import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import { securityDestinations } from '@/server/db/schema';
import type { NotificationChannel } from './contract';

/**
 * Where a reviewer can be reached, and how that is proven.
 *
 * A destination is inert until its owner proves control of it with a one-time
 * code sent to that exact address, number or routing key. The code is stored as
 * a keyed hash, expires, and is bounded in attempts, so a stolen database row
 * cannot be turned into a working destination.
 *
 * Reads are masked. The full value is used only when a message is actually sent,
 * and it is never returned to a browser or written to a log.
 */

export type DestinationChannel = Extract<NotificationChannel, 'email' | 'sms' | 'pager'>;

export const DESTINATION_CHANNELS: readonly DestinationChannel[] = ['email', 'sms', 'pager'];

export const CODE_TTL_MINUTES = 15;
export const MAX_CODE_ATTEMPTS = 5;

export type DestinationRow = {
  id: string;
  channel: DestinationChannel;
  destination: string;
  verifiedAt: Date | null;
  createdAt: Date;
};

export type DestinationView = {
  id: string;
  channel: DestinationChannel;
  masked: string;
  verifiedAt: Date | null;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+\.[^\s@]{2,}$/;
const PHONE_PATTERN = /^\+[1-9][0-9]{6,14}$/;
/** PagerDuty routing keys are 32 characters of base32-ish text. */
const ROUTING_KEY_PATTERN = /^[A-Za-z0-9]{20,64}$/;

/**
 * Validates a destination for its channel.
 *
 * Phone numbers must be in international form: a national number has no meaning
 * without a country, and guessing one would silently text the wrong person.
 */
export function normaliseDestination(
  channel: DestinationChannel,
  input: string,
): { ok: true; value: string } | { ok: false; reason: string } {
  const value = input.trim();

  if (channel === 'email') {
    const lower = value.toLowerCase();
    if (lower.length > 320 || !EMAIL_PATTERN.test(lower)) {
      return { ok: false, reason: 'Enter a valid email address.' };
    }
    return { ok: true, value: lower };
  }

  if (channel === 'sms') {
    const compact = value.replace(/[\s()-]/g, '');
    if (!PHONE_PATTERN.test(compact)) {
      return {
        ok: false,
        reason: 'Enter the number in international form, starting with + and the country code.',
      };
    }
    return { ok: true, value: compact };
  }

  if (!ROUTING_KEY_PATTERN.test(value)) {
    return { ok: false, reason: 'A paging routing key is 20–64 letters and digits.' };
  }
  return { ok: true, value };
}

/** What a reader may see: enough to recognise, not enough to abuse. */
export function maskDestination(channel: DestinationChannel, value: string): string {
  if (channel === 'email') {
    const [local, domain] = value.split('@');
    if (!domain) return '***';
    const head = (local ?? '').slice(0, 2);
    return `${head}${'*'.repeat(Math.max((local ?? '').length - 2, 1))}@${domain}`;
  }
  if (channel === 'sms') {
    return `${value.slice(0, 4)}${'*'.repeat(Math.max(value.length - 7, 2))}${value.slice(-3)}`;
  }
  return `${value.slice(0, 4)}${'*'.repeat(8)}`;
}

function pepper(env: Record<string, string | undefined>): string {
  return (
    env.SECURITY_NOTIFY_CODE_SECRET?.trim() ||
    env.IP_HASH_SALT?.trim() ||
    'caravan-development-code-pepper'
  );
}

export function hashCode(
  channel: DestinationChannel,
  destination: string,
  code: string,
  env: Record<string, string | undefined> = process.env,
): string {
  return createHmac('sha256', pepper(env))
    .update(`${channel}:${destination}:${code}`)
    .digest('hex');
}

export function codesMatch(expectedHex: string, received: string, actualHex: string): boolean {
  if (received.length !== 6 || !/^[0-9]{6}$/.test(received)) return false;
  const a = Buffer.from(expectedHex, 'hex');
  const b = Buffer.from(actualHex, 'hex');
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(a, b);
}

export function generateCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export async function listDestinations(
  db: AppDatabase,
  input: { userId: string },
): Promise<DestinationView[]> {
  const rows = await db
    .select({
      id: securityDestinations.id,
      channel: securityDestinations.channel,
      destination: securityDestinations.destination,
      verifiedAt: securityDestinations.verifiedAt,
      createdAt: securityDestinations.createdAt,
    })
    .from(securityDestinations)
    .where(eq(securityDestinations.userId, input.userId))
    .orderBy(securityDestinations.channel);

  return rows
    .filter((row): row is typeof row & { channel: DestinationChannel } =>
      DESTINATION_CHANNELS.includes(row.channel as DestinationChannel),
    )
    .map((row) => ({
      id: row.id,
      channel: row.channel,
      masked: maskDestination(row.channel, row.destination),
      verifiedAt: row.verifiedAt,
    }));
}

/**
 * Stores or replaces a destination and issues a fresh code.
 *
 * Replacing the value clears any earlier verification: a destination that was
 * proven is not proven any more once the address changes.
 */
export async function setDestination(
  db: AppDatabase,
  input: {
    userId: string;
    channel: DestinationChannel;
    destination: string;
    now?: Date;
    env?: Record<string, string | undefined>;
  },
): Promise<{ ok: true; code: string; destination: string } | { ok: false; reason: string }> {
  const normalised = normaliseDestination(input.channel, input.destination);
  if (!normalised.ok) return normalised;

  const now = input.now ?? new Date();
  const code = generateCode();
  const codeHash = hashCode(input.channel, normalised.value, code, input.env ?? process.env);

  await db
    .insert(securityDestinations)
    .values({
      userId: input.userId,
      channel: input.channel,
      destination: normalised.value,
      codeHash,
      codeExpiresAt: new Date(now.getTime() + CODE_TTL_MINUTES * 60 * 1000),
      codeAttempts: 0,
      verifiedAt: null,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [securityDestinations.userId, securityDestinations.channel],
      set: {
        destination: normalised.value,
        codeHash,
        codeExpiresAt: new Date(now.getTime() + CODE_TTL_MINUTES * 60 * 1000),
        codeAttempts: 0,
        verifiedAt: null,
        updatedAt: now,
      },
    });

  return { ok: true, code, destination: normalised.value };
}

/**
 * Checks a code. A wrong code burns an attempt; the fifth closes the window so
 * the row cannot be brute-forced, and a new code has to be requested.
 */
export async function confirmDestination(
  db: AppDatabase,
  input: {
    userId: string;
    channel: DestinationChannel;
    code: string;
    now?: Date;
    env?: Record<string, string | undefined>;
  },
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const now = input.now ?? new Date();
  const [row] = await db
    .select({
      id: securityDestinations.id,
      destination: securityDestinations.destination,
      codeHash: securityDestinations.codeHash,
      codeExpiresAt: securityDestinations.codeExpiresAt,
      codeAttempts: securityDestinations.codeAttempts,
      verifiedAt: securityDestinations.verifiedAt,
    })
    .from(securityDestinations)
    .where(
      and(
        eq(securityDestinations.userId, input.userId),
        eq(securityDestinations.channel, input.channel),
      ),
    )
    .limit(1);

  if (!row) return { ok: false, reason: 'No destination is saved for that channel.' };
  if (row.verifiedAt) return { ok: true };
  if (!row.codeHash || !row.codeExpiresAt) {
    return { ok: false, reason: 'Request a new code for this destination.' };
  }
  if (row.codeExpiresAt.getTime() <= now.getTime()) {
    return { ok: false, reason: 'That code has expired. Request a new one.' };
  }
  if (row.codeAttempts >= MAX_CODE_ATTEMPTS) {
    return { ok: false, reason: 'Too many attempts. Request a new code.' };
  }

  const expected = hashCode(input.channel, row.destination, input.code, input.env ?? process.env);
  if (!codesMatch(row.codeHash, input.code, expected)) {
    await db
      .update(securityDestinations)
      .set({
        codeAttempts: row.codeAttempts + 1,
        codeHash: row.codeAttempts + 1 >= MAX_CODE_ATTEMPTS ? null : row.codeHash,
        updatedAt: now,
      })
      .where(eq(securityDestinations.id, row.id));
    return { ok: false, reason: 'That code is not correct.' };
  }

  await db
    .update(securityDestinations)
    .set({ verifiedAt: now, codeHash: null, codeExpiresAt: null, updatedAt: now })
    .where(eq(securityDestinations.id, row.id));

  return { ok: true };
}

/** Digest of a request body, stored with a receipt so it can be tied to what arrived. */
export function bodyDigest(rawBody: string): string {
  return createHash('sha256').update(rawBody).digest('hex');
}
