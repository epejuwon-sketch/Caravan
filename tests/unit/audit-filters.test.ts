import { describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { parseAuditFilters } from "@/modules/audit/filters";

function url(query: string): URL {
  return new URL(`https://caravan.test/admin/audit${query}`);
}

describe("parseAuditFilters", () => {
  it("returns undefined fields for an empty query", () => {
    expect(parseAuditFilters(url(""))).toEqual({
      eventType: undefined,
      entityType: undefined,
      actorUserId: undefined,
      result: undefined,
      search: undefined,
      from: undefined,
      to: undefined,
      before: undefined,
      limit: undefined,
    });
  });

  it("trims text and parses dates", () => {
    const filters = parseAuditFilters(
      url("?eventType=%20application.submitted%20&from=2026-01-01&to=2026-02-01"),
    );
    expect(filters.eventType).toBe("application.submitted");
    expect(filters.from?.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(filters.to?.toISOString()).toBe("2026-02-01T00:00:00.000Z");
  });

  it("rejects an unknown result value instead of ignoring it", () => {
    expect(() => parseAuditFilters(url("?result=maybe"))).toThrow(AppError);
  });

  it("rejects a limit outside 1 to 100", () => {
    expect(() => parseAuditFilters(url("?limit=0"))).toThrow(/"limit"/);
    expect(() => parseAuditFilters(url("?limit=101"))).toThrow(/"limit"/);
    expect(() => parseAuditFilters(url("?limit=abc"))).toThrow(/"limit"/);
    expect(parseAuditFilters(url("?limit=25")).limit).toBe(25);
  });

  it("requires both halves of a cursor", () => {
    expect(() => parseAuditFilters(url("?before=2026-01-01"))).toThrow(
      /both before and beforeId/,
    );
    expect(() => parseAuditFilters(url("?beforeId=abc"))).toThrow(
      /both before and beforeId/,
    );
  });

  it("builds the cursor when both halves are present", () => {
    const filters = parseAuditFilters(
      url("?before=2026-01-01T00:00:00Z&beforeId=00000000-0000-0000-0000-000000000001"),
    );
    expect(filters.before?.id).toBe("00000000-0000-0000-0000-000000000001");
  });

  it("rejects an over-long search term", () => {
    expect(() => parseAuditFilters(url(`?search=${"a".repeat(201)}`))).toThrow(
      /"search" is too long/,
    );
  });
});
