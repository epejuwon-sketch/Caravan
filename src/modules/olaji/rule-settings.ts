import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { recordAuditEvent } from '@/modules/audit/audit';
import { securityRuleSettings } from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import type { Actor } from '@/modules/identity/permissions';
import { assertSecurityManage } from './access';

/**
 * Which rules an administrator has paused.
 *
 * A rule is enabled unless a row here says otherwise, so the evaluation path
 * costs one small read and the table stays empty in normal operation. Pausing
 * is the only runtime change an operator may make: thresholds, windows and
 * evidence requirements belong to the release that shipped them, which is what
 * stops a runtime edit from bypassing review.
 *
 * Every change requires a reason and is written to the audit trail with the
 * previous state, so a paused rule can always be explained later.
 */

export type RuleSetting = {
  enabled: boolean;
  reason: string;
  updatedAt: Date;
};

export type RuleSettingMap = Map<string, RuleSetting>;

export async function loadRuleSettings(db: AppDatabase): Promise<RuleSettingMap> {
  const rows = await db
    .select({
      key: securityRuleSettings.key,
      enabled: securityRuleSettings.enabled,
      reason: securityRuleSettings.reason,
      updatedAt: securityRuleSettings.updatedAt,
    })
    .from(securityRuleSettings);

  return new Map(
    rows.map((row) => [
      row.key,
      { enabled: row.enabled, reason: row.reason, updatedAt: row.updatedAt },
    ]),
  );
}

export function ruleIsEnabled(settings: RuleSettingMap, key: string): boolean {
  return settings.get(key)?.enabled ?? true;
}

export const ruleStateSchema = z.object({
  key: z.string().trim().min(3).max(100),
  enabled: z.boolean(),
  reason: z.string().trim().min(10, 'Give a reason of at least 10 characters.').max(500),
});

export type SetRuleStateResult =
  | { ok: true; changed: boolean; enabled: boolean }
  | { ok: false; code: 'invalid' | 'unknown_rule' | 'unchanged'; message: string };

/**
 * Enables or pauses one rule.
 *
 * `knownKeys` is supplied by the caller so this module does not import the rule
 * registry (the registry imports this one). A key that is not in the shipped
 * registry is refused: an administrator cannot invent a rule, and cannot enable
 * a rule this build does not implement.
 */
export async function setRuleEnabled(
  db: AppDatabase,
  input: {
    actor: Actor;
    key: string;
    enabled: boolean;
    reason: string;
    knownKeys: ReadonlySet<string>;
    now?: Date;
  },
): Promise<SetRuleStateResult> {
  assertSecurityManage(input.actor);

  const parsed = ruleStateSchema.safeParse({
    key: input.key,
    enabled: input.enabled,
    reason: input.reason,
  });
  if (!parsed.success) {
    return {
      ok: false,
      code: 'invalid',
      message: parsed.error.issues[0]?.message ?? 'That rule change is not valid.',
    };
  }

  if (!input.knownKeys.has(parsed.data.key)) {
    return {
      ok: false,
      code: 'unknown_rule',
      message: 'That rule is not part of this build, so it cannot be enabled or paused.',
    };
  }

  const now = input.now ?? new Date();
  const [existing] = await db
    .select({
      enabled: securityRuleSettings.enabled,
      reason: securityRuleSettings.reason,
    })
    .from(securityRuleSettings)
    .where(eq(securityRuleSettings.key, parsed.data.key))
    .limit(1);

  const previousEnabled = existing?.enabled ?? true;
  if (previousEnabled === parsed.data.enabled) {
    return {
      ok: false,
      code: 'unchanged',
      message: parsed.data.enabled
        ? 'That rule is already enabled.'
        : 'That rule is already paused.',
    };
  }

  await db.transaction(async (tx) => {
    await tx
      .insert(securityRuleSettings)
      .values({
        key: parsed.data.key,
        enabled: parsed.data.enabled,
        reason: parsed.data.reason,
        updatedByUserId: input.actor.userId,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: securityRuleSettings.key,
        set: {
          enabled: parsed.data.enabled,
          reason: parsed.data.reason,
          updatedByUserId: input.actor.userId,
          updatedAt: now,
        },
      });

    await recordAuditEvent(tx, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: parsed.data.enabled ? 'security.rule.enabled' : 'security.rule.paused',
      entityType: 'security_rule',
      metadata: {
        key: parsed.data.key,
        previousEnabled,
        enabled: parsed.data.enabled,
        reason: parsed.data.reason,
      },
    });
  });

  return { ok: true, changed: true, enabled: parsed.data.enabled };
}
