import { createHash } from 'node:crypto';
import type { duplicateMatchStrength } from '@/server/db/schema/enums';

type DuplicateMatchStrength = (typeof duplicateMatchStrength.enumValues)[number];
import { canonicaliseUrl } from './url-safety';

/**
 * Conservative duplicate detection.
 *
 * These functions only ever *suggest* matches for a human. Nothing is merged or
 * discarded automatically, because two funders routinely run programmes with
 * the same name and a wrong merge is harder to notice than a wrong duplicate.
 */

const STOPWORDS = new Set([
  'the',
  'a',
  'an',
  'of',
  'for',
  'and',
  'or',
  'to',
  'in',
  'on',
  'at',
  'by',
  'with',
  'from',
  'programme',
  'program',
  'scheme',
  'call',
  'application',
  'applications',
  'open',
  'now',
  '2024',
  '2025',
  '2026',
  '2027',
]);

/** Lowercases, strips accents and punctuation, and drops boilerplate words. */
export function normaliseTitle(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((token) => token !== '' && !STOPWORDS.has(token))
    .join(' ')
    .trim();
}

export function titleTokens(title: string): Set<string> {
  const normalised = normaliseTitle(title);
  return new Set(normalised === '' ? [] : normalised.split(' '));
}

/** Jaccard similarity over title tokens: 0 (nothing shared) to 1 (identical). */
export function titleSimilarity(a: string, b: string): number {
  const left = titleTokens(a);
  const right = titleTokens(b);
  if (left.size === 0 || right.size === 0) return 0;

  let shared = 0;
  for (const token of left) {
    if (right.has(token)) shared += 1;
  }

  return shared / (left.size + right.size - shared);
}

export function normaliseProviderName(name: string | null | undefined): string {
  if (!name) return '';
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(limited|ltd|plc|inc|llc|foundation|trust|fund|nigeria)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Stable per-source identity for a discovered record. Two runs that see the same
 * programme produce the same fingerprint, so the queue does not fill with copies.
 */
export function fingerprintFor(input: {
  title: string;
  sourceUrl: string;
  externalId?: string | null;
}): string {
  const basis = input.externalId
    ? `external:${input.externalId.trim().toLowerCase()}`
    : `url:${canonicaliseUrl(input.sourceUrl)}`;
  const title = normaliseTitle(input.title);
  return createHash('sha256').update(`${basis}|${title}`).digest('hex').slice(0, 40);
}

export type ExistingRecord = {
  id: string;
  title: string;
  officialUrl: string;
  providerName?: string | null;
};

export type DuplicateMatch = {
  opportunityId: string;
  strength: DuplicateMatchStrength;
  score: number;
  reason: string;
};

export const SIMILAR_TITLE_THRESHOLD = 0.8;

/**
 * Scores a discovered record against known records. Returns at most five
 * matches, strongest first, with the evidence behind each suggestion.
 */
export function scoreDuplicates(
  record: { title: string; sourceUrl: string; providerName?: string | null },
  existing: readonly ExistingRecord[],
): DuplicateMatch[] {
  const canonical = canonicaliseUrl(record.sourceUrl);
  const normalisedTitle = normaliseTitle(record.title);
  const provider = normaliseProviderName(record.providerName);
  const matches: DuplicateMatch[] = [];

  for (const candidate of existing) {
    if (canonicaliseUrl(candidate.officialUrl) === canonical) {
      matches.push({
        opportunityId: candidate.id,
        strength: 'canonical_url',
        score: 1,
        reason: 'The official application URL is identical.',
      });
      continue;
    }

    const candidateTitle = normaliseTitle(candidate.title);
    const candidateProvider = normaliseProviderName(candidate.providerName);
    const sameProvider =
      provider !== '' && candidateProvider !== '' && provider === candidateProvider;

    if (sameProvider && normalisedTitle !== '' && normalisedTitle === candidateTitle) {
      matches.push({
        opportunityId: candidate.id,
        strength: 'provider_and_title',
        score: 0.9,
        reason: 'Same provider and an identical normalised title.',
      });
      continue;
    }

    const similarity = titleSimilarity(record.title, candidate.title);
    if (similarity >= SIMILAR_TITLE_THRESHOLD) {
      matches.push({
        opportunityId: candidate.id,
        strength: 'similar_title',
        score: sameProvider ? 0.75 : 0.6,
        reason: sameProvider
          ? `Titles are ${Math.round(similarity * 100)}% similar and the provider matches.`
          : `Titles are ${Math.round(similarity * 100)}% similar, but the provider differs.`,
      });
    }
  }

  return matches.sort((a, b) => b.score - a.score).slice(0, 5);
}
