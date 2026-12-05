import { createHash } from "node:crypto";

/** Collapses every run of whitespace to one space and trims the ends. */
export function normaliseWhitespace(input: string): string {
  return input.replace(/\s+/g, " ").trim();
}

/** Folds accents and strips characters that are not ASCII letters or digits. */
export function foldToAscii(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7e]/g, "");
}

/**
 * Comparison key for titles. Case, punctuation, spacing and accents are
 * removed; the result is never stored as a display value.
 */
export function normaliseTitle(input: string): string {
  return foldToAscii(input)
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Matches the provider registry's own normalised-name rule. */
export function normaliseProviderName(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

export function slugify(input: string): string {
  return foldToAscii(input)
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

/**
 * A slug plus a short disambiguating hash.
 *
 * Truncation happens before the hash is appended, and any hyphen left by the
 * cut is removed: the database requires single hyphens between segments.
 */
export function slugWithSuffix(input: string, suffix: string, maxBase = 100): string {
  const base = slugify(input).slice(0, maxBase).replace(/-+$/, "") || "entry";
  return `${base}-${suffix}`;
}

export function truncate(input: string, max: number): string {
  if (input.length <= max) return input;
  return `${input.slice(0, Math.max(max - 1, 0)).trimEnd()}…`;
}

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

/** Token set used by the duplicate matcher. */
export function tokenSet(input: string): Set<string> {
  return new Set(
    normaliseTitle(input)
      .split(" ")
      .filter((token) => token.length > 2),
  );
}
