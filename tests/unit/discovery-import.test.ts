import { describe, expect, it } from "vitest";

import { parseCsv, rowsFromCsv, rowsFromJson } from "@/modules/discovery/import/curated";
import { curatedRowSchema } from "@/modules/discovery/schemas";

describe("CSV reading", () => {
  it("handles quoted fields, commas and escaped quotes", () => {
    const rows = parseCsv('title,summary\n"Grant, phase 2","They said ""apply now"""\n');
    expect(rows).toEqual([
      ["title", "summary"],
      ["Grant, phase 2", 'They said "apply now"'],
    ]);
  });

  it("handles CRLF line endings", () => {
    expect(parseCsv("a,b\r\n1,2\r\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("maps rows to header keys", () => {
    const rows = rowsFromCsv(
      "title,url,currency\nExample Grant,https://example.org/g,NGN\n",
    );
    expect(rows).toEqual([
      { title: "Example Grant", url: "https://example.org/g", currency: "NGN" },
    ]);
  });

  it("ignores blank lines", () => {
    expect(rowsFromCsv("title,url\n\nExample,https://example.org/g\n")).toHaveLength(1);
  });
});

describe("JSON reading", () => {
  it("accepts a bare array", () => {
    expect(rowsFromJson('[{"title":"A","url":"https://example.org"}]')).toHaveLength(1);
  });

  it("accepts an object with a rows array", () => {
    expect(rowsFromJson('{"rows":[{"title":"A"}]}')).toHaveLength(1);
  });

  it("rejects any other shape", () => {
    expect(() => rowsFromJson('{"items":[]}')).toThrow();
  });
});

describe("curated row contract", () => {
  it("requires a title and an official URL", () => {
    expect(
      curatedRowSchema.safeParse({ title: "A", url: "https://example.org" }).success,
    ).toBe(false);
    expect(curatedRowSchema.safeParse({ title: "Example Grant" }).success).toBe(false);
    expect(
      curatedRowSchema.safeParse({ title: "Example Grant", url: "https://example.org" })
        .success,
    ).toBe(true);
  });

  it("rejects a non-http URL", () => {
    expect(
      curatedRowSchema.safeParse({ title: "Example Grant", url: "javascript:alert(1)" })
        .success,
    ).toBe(false);
  });
});
