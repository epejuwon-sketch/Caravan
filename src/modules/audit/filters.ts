import { AppError } from "@/lib/errors";
import type { AuditFilters } from "@/modules/audit/query";
import type { AuditResult } from "@/modules/database/schema";

/**
 * Query-string parsing for audit pages. Unknown or malformed values are
 * rejected rather than silently ignored, so a filter that did not apply is
 * never mistaken for a filter that matched nothing.
 */

function text(url: URL, key: string, max = 120): string | undefined {
  const value = url.searchParams.get(key)?.trim();
  if (!value) return undefined;
  if (value.length > max) {
    throw new AppError(`"${key}" is too long.`, { code: "BAD_REQUEST" });
  }
  return value;
}

function date(url: URL, key: string): Date | undefined {
  const value = url.searchParams.get(key);
  if (!value) return undefined;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new AppError(`"${key}" is not a valid date.`, { code: "BAD_REQUEST" });
  }
  return parsed;
}

export function parseAuditFilters(url: URL): AuditFilters {
  const resultRaw = url.searchParams.get("result");
  if (resultRaw && resultRaw !== "success" && resultRaw !== "failure") {
    throw new AppError('"result" must be success or failure.', { code: "BAD_REQUEST" });
  }
  const limitRaw = url.searchParams.get("limit");
  const limit = limitRaw ? Number(limitRaw) : undefined;
  if (limit !== undefined && (!Number.isFinite(limit) || limit < 1 || limit > 100)) {
    throw new AppError('"limit" must be between 1 and 100.', { code: "BAD_REQUEST" });
  }

  const beforeAt = date(url, "before");
  const beforeId = text(url, "beforeId", 64);
  if ((beforeAt && !beforeId) || (!beforeAt && beforeId)) {
    throw new AppError("A cursor needs both before and beforeId.", {
      code: "BAD_REQUEST",
    });
  }

  return {
    eventType: text(url, "eventType"),
    entityType: text(url, "entityType"),
    actorUserId: text(url, "actorUserId", 64),
    result: (resultRaw as AuditResult | null) ?? undefined,
    search: text(url, "search", 200),
    from: date(url, "from"),
    to: date(url, "to"),
    before: beforeAt && beforeId ? { createdAt: beforeAt, id: beforeId } : undefined,
    limit,
  };
}
