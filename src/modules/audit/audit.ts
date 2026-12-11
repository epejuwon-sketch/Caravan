import type { AppDatabase } from '@/server/db/types';
import { auditEvents } from '@/server/db/schema';
import type { ActorType } from '@/server/db/schema/enums';

export type AuditEventInput = {
  actorType: ActorType;
  actorUserId?: string | null;
  /** The integration principal behind a machine request; null for human events. */
  actorIntegrationId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  organisationId?: string | null;
  metadata?: Record<string, unknown>;
  ipHash?: string | null;
};

const SENSITIVE_KEY = /pass(word)?|secret|token|authorization|api[-_]?key|credential|cookie/i;
const MAX_STRING_LENGTH = 500;
const MAX_DEPTH = 3;

/**
 * Reduces audit metadata to non-sensitive, bounded values. Called before every
 * write so credentials and document contents cannot reach the audit log.
 */
export function sanitizeAuditMetadata(
  metadata: Record<string, unknown> | undefined,
  depth = 0,
): Record<string, unknown> {
  if (!metadata) {
    return {};
  }
  if (depth > MAX_DEPTH) {
    return {};
  }

  const sanitized: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(metadata)) {
    if (SENSITIVE_KEY.test(key)) {
      sanitized[key] = '[redacted]';
      continue;
    }

    if (typeof value === 'string') {
      sanitized[key] =
        value.length > MAX_STRING_LENGTH ? `${value.slice(0, MAX_STRING_LENGTH)}…` : value;
      continue;
    }

    if (value === null || typeof value === 'number' || typeof value === 'boolean') {
      sanitized[key] = value;
      continue;
    }

    if (value instanceof Date) {
      sanitized[key] = value.toISOString();
      continue;
    }

    if (Array.isArray(value)) {
      sanitized[key] = value
        .slice(0, 20)
        .map((item) => (typeof item === 'string' ? item.slice(0, MAX_STRING_LENGTH) : '[omitted]'));
      continue;
    }

    if (typeof value === 'object') {
      sanitized[key] = sanitizeAuditMetadata(value as Record<string, unknown>, depth + 1);
    }
  }

  return sanitized;
}

/** Accepts the pool handle or a transaction, so financial writes and their audit row commit together. */
export type AuditWriter = Pick<AppDatabase, 'insert'>;

export async function recordAuditEvent(db: AuditWriter, event: AuditEventInput): Promise<void> {
  await db.insert(auditEvents).values({
    actorType: event.actorType,
    actorUserId: event.actorUserId ?? null,
    actorIntegrationId: event.actorIntegrationId ?? null,
    action: event.action,
    entityType: event.entityType,
    entityId: event.entityId ?? null,
    organisationId: event.organisationId ?? null,
    metadata: sanitizeAuditMetadata(event.metadata),
    ipHash: event.ipHash ?? null,
  });
}
