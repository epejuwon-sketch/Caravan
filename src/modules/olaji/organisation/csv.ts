/**
 * One CSV cell, safe for a spreadsheet.
 *
 * The organisation name is the only free-text value in the security report, and
 * it is user-supplied. A cell beginning with `=`, `+`, `-` or `@` is treated as
 * a formula by spreadsheet software, so it is prefixed with an apostrophe and
 * every cell is quoted.
 */
export function csvCell(value: string | number): string {
  const text = String(value);
  const guarded = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${guarded.replaceAll('"', '""')}"`;
}
