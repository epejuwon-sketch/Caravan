/**
 * Helpers for building safe text predicates. Framework-free so they can be unit
 * tested without a database.
 */

/** Escapes LIKE wildcards so user input cannot broaden a search unexpectedly. */
export function escapeLikePattern(input: string): string {
  return input.replace(/[\\%_]/g, (match) => `\\${match}`);
}

/** Wraps a user term in a case-insensitive "contains" pattern. */
export function containsPattern(input: string): string {
  return `%${escapeLikePattern(input)}%`;
}

const MAX_TERMS = 8;
const MAX_TERM_LENGTH = 32;

/**
 * Converts free text into a PostgreSQL `to_tsquery` expression.
 *
 * Every token is reduced to letters and digits before being emitted, so no
 * tsquery operator (`&`, `|`, `!`, `(`, `:`, `*`) can reach the query grammar
 * from user input. Each token gets a `:*` suffix so partial words match while
 * the user is still typing. Returns null when there is nothing searchable.
 */
export function buildTsQuery(input: string): string | null {
  const tokens = input
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 0)
    .map((token) => token.slice(0, MAX_TERM_LENGTH))
    .slice(0, MAX_TERMS);

  if (tokens.length === 0) {
    return null;
  }

  return tokens.map((token) => `${token}:*`).join(' & ');
}
