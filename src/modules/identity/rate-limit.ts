import { lt, sql } from 'drizzle-orm';
import { rateLimitBuckets } from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';

const MINUTE = 60_000;

export type RateLimitRule = {
  readonly name: string;
  readonly limit: number;
  readonly windowMs: number;
};

/**
 * Limits are per named bucket. Callers combine them (for example per IP *and*
 * per email) so one leaked address cannot be used to enumerate accounts and one
 * host cannot hammer the service.
 */
export const RATE_LIMITS = {
  register: { name: 'auth.register', limit: 5, windowMs: 15 * MINUTE },
  signInByIp: { name: 'auth.sign_in.ip', limit: 20, windowMs: 15 * MINUTE },
  signInByEmail: { name: 'auth.sign_in.email', limit: 8, windowMs: 15 * MINUTE },
  passwordResetRequest: { name: 'auth.reset.request', limit: 5, windowMs: 15 * MINUTE },
  passwordResetByEmail: { name: 'auth.reset.email', limit: 3, windowMs: 60 * MINUTE },
  passwordResetComplete: { name: 'auth.reset.complete', limit: 10, windowMs: 15 * MINUTE },
  verifyEmail: { name: 'auth.verify_email', limit: 10, windowMs: 15 * MINUTE },
  invitationCreate: { name: 'org.invitation.create', limit: 20, windowMs: 60 * MINUTE },
  invitationAccept: { name: 'org.invitation.accept', limit: 20, windowMs: 60 * MINUTE },
  sensitiveChange: { name: 'auth.sensitive', limit: 10, windowMs: 60 * MINUTE },
  // AURIELA costs money per call, so the budget is per user, not per IP.
  aurielaMessage: { name: 'auriela.message', limit: 20, windowMs: 15 * MINUTE },
  // Profile writes are cheap but audited; the limit exists to bound abuse.
  profileUpdate: { name: 'profile.update', limit: 30, windowMs: 60 * MINUTE },
  eligibilityRefresh: { name: 'eligibility.refresh', limit: 20, windowMs: 60 * MINUTE },
  // Application and document writes are audited; the limits bound accidental
  // double submits and abusive loops without getting in the way of real work.
  applicationCreate: { name: 'application.create', limit: 20, windowMs: 60 * MINUTE },
  applicationWrite: { name: 'application.write', limit: 120, windowMs: 60 * MINUTE },
  documentUpload: { name: 'document.upload', limit: 30, windowMs: 60 * MINUTE },
  // Internal review writes (assignments, criteria, assessments, notes) are audited.
  reviewWrite: { name: 'review.write', limit: 120, windowMs: 60 * MINUTE },
  // Provider portal writes: verification claims, programme edits, decisions and
  // messages are all audited and externally visible, so they are bounded.
  providerWrite: { name: 'provider.write', limit: 120, windowMs: 60 * MINUTE },
  providerVerification: { name: 'provider.verification', limit: 10, windowMs: 60 * MINUTE },
  providerDecision: { name: 'provider.decision', limit: 60, windowMs: 60 * MINUTE },
  providerMessage: { name: 'provider.message', limit: 120, windowMs: 60 * MINUTE },
  // OLAJI: running evaluation is a bounded batch job, and review writes are
  // audited. Both are staff-only, so the limits guard against a stuck page
  // rather than an attacker.
  securityProcess: { name: 'security.process', limit: 12, windowMs: 60 * MINUTE },
  securityAdminWrite: { name: 'security.admin.write', limit: 120, windowMs: 60 * MINUTE },
  aurielaConversationCreate: {
    name: 'auriela.conversation.create',
    limit: 15,
    windowMs: 60 * MINUTE,
  },
  // Contact Sales is a public form, so the bucket is per IP and deliberately tight.
  salesEnquiry: { name: 'sales.enquiry', limit: 3, windowMs: 60 * MINUTE },
} as const satisfies Record<string, RateLimitRule>;

export type RateLimitDecision = {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
};

export function buildRateLimitKey(rule: RateLimitRule, identifier: string): string {
  const normalized = identifier.trim().toLowerCase().slice(0, 160);
  return `${rule.name}:${normalized}`;
}

/**
 * Fixed-window counter. The increment and window rollover happen in a single
 * statement, so concurrent requests across instances cannot both observe a
 * stale count and exceed the limit.
 */
export async function consumeRateLimit(
  db: AppDatabase,
  rule: RateLimitRule,
  identifier: string,
  options: { now?: Date; cleanupProbability?: number } = {},
): Promise<RateLimitDecision> {
  const now = options.now ?? new Date();
  const key = buildRateLimitKey(rule, identifier);
  const windowStartMs = Math.floor(now.getTime() / rule.windowMs) * rule.windowMs;
  const windowStart = new Date(windowStartMs);
  const windowEndsAt = new Date(windowStartMs + rule.windowMs);
  const expiresAt = new Date(windowEndsAt.getTime() + rule.windowMs);

  const result = await db.execute(sql`
    insert into rate_limit_buckets (key, window_start, count, expires_at)
    values (${key}, ${windowStart}, 1, ${expiresAt})
    on conflict (key) do update set
      count = case
        when rate_limit_buckets.window_start = excluded.window_start
        then rate_limit_buckets.count + 1
        else 1
      end,
      window_start = excluded.window_start,
      expires_at = excluded.expires_at
    returning count
  `);

  const rows = (result as unknown as { rows: { count: number }[] }).rows ?? [];
  const count = Number(rows[0]?.count ?? 1);

  const cleanupProbability = options.cleanupProbability ?? 0.02;
  if (Math.random() < cleanupProbability) {
    await db.delete(rateLimitBuckets).where(lt(rateLimitBuckets.expiresAt, now));
  }

  return {
    allowed: count <= rule.limit,
    limit: rule.limit,
    remaining: Math.max(0, rule.limit - count),
    retryAfterSeconds: Math.max(1, Math.ceil((windowEndsAt.getTime() - now.getTime()) / 1000)),
  };
}

export async function resetRateLimit(
  db: AppDatabase,
  rule: RateLimitRule,
  identifier: string,
): Promise<void> {
  await db
    .delete(rateLimitBuckets)
    .where(sql`${rateLimitBuckets.key} = ${buildRateLimitKey(rule, identifier)}`);
}

export function retryAfterMessage(decision: RateLimitDecision): string {
  const minutes = Math.max(1, Math.ceil(decision.retryAfterSeconds / 60));
  return `Too many attempts. Try again in about ${minutes} minute${minutes === 1 ? '' : 's'}.`;
}
