/**
 * Field-level change detection between two extractions of the same source URL.
 *
 * The comparison is over leaf values, so a reviewer sees "deadline changed"
 * rather than "the document hash changed". The previous and current leaves are
 * stored with the change, which is append-only.
 */

export interface ChangeDiff {
  readonly fields: readonly string[];
  readonly previous: Readonly<Record<string, unknown>>;
  readonly current: Readonly<Record<string, unknown>>;
}

const MAX_FIELDS = 50;

function flatten(value: unknown, prefix: string, out: Map<string, unknown>): void {
  if (value === null || typeof value !== "object") {
    out.set(prefix, value ?? null);
    return;
  }
  if (Array.isArray(value)) {
    out.set(prefix, JSON.stringify(value));
    return;
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    flatten(child, prefix.length === 0 ? key : `${prefix}.${key}`, out);
  }
}

export function diffExtracted(previous: unknown, current: unknown): ChangeDiff {
  const before = new Map<string, unknown>();
  const after = new Map<string, unknown>();
  flatten(previous, "", before);
  flatten(current, "", after);

  const fields: string[] = [];
  const previousValues: Record<string, unknown> = {};
  const currentValues: Record<string, unknown> = {};

  const keys = new Set([...before.keys(), ...after.keys()]);
  for (const key of [...keys].sort()) {
    const left = before.get(key);
    const right = after.get(key);
    if (JSON.stringify(left) === JSON.stringify(right)) continue;
    if (fields.length >= MAX_FIELDS) break;
    fields.push(key);
    previousValues[key] = left ?? null;
    currentValues[key] = right ?? null;
  }

  return { fields, previous: previousValues, current: currentValues };
}
