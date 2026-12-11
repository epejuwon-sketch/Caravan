/**
 * CSV export serialisation.
 *
 * Two rules matter more than formatting:
 * 1. A cell whose text begins with `=`, `+`, `-`, `@`, tab or carriage return is
 *    executed as a formula by spreadsheet software. Such strings are prefixed
 *    with an apostrophe. Numbers are written as numbers and are never prefixed.
 * 2. Exports are bounded. A report that would exceed `MAX_EXPORT_ROWS` refuses
 *    instead of silently truncating, because a partial report presented as whole
 *    is worse than an error.
 */
export const MAX_EXPORT_ROWS = 5000;

export type CsvColumn = { key: string; label: string };

const FORMULA_START = /^[=+\-@\t\r]/;

function formatCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return String(value);
}

/** Quotes when needed and neutralises spreadsheet formula prefixes in text. */
export function escapeCsvField(value: unknown): string {
  const raw = formatCell(value);
  if (raw === '') return '';

  let text = raw;
  if (typeof value === 'string' && FORMULA_START.test(text)) {
    text = `'${text}`;
  }

  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function toCsv(
  columns: readonly CsvColumn[],
  rows: readonly Record<string, unknown>[],
): string {
  if (rows.length > MAX_EXPORT_ROWS) {
    throw new Error(`Export exceeds the ${MAX_EXPORT_ROWS} row limit.`);
  }

  const header = columns.map((column) => escapeCsvField(column.label)).join(',');
  const body = rows.map((row) =>
    columns.map((column) => escapeCsvField(row[column.key])).join(','),
  );
  // CRLF and a UTF-8 BOM: Excel on Windows misreads both otherwise.
  return `\ufeff${[header, ...body].join('\r\n')}\r\n`;
}

export function csvFileName(parts: readonly string[], now: Date): string {
  const stamp = now.toISOString().slice(0, 10);
  const slug = parts
    .join('-')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return `caravan-${slug}-${stamp}.csv`;
}
