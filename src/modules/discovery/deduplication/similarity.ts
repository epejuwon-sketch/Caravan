import { normaliseTitle, tokenSet } from "../normalisation/text";

/**
 * Deterministic similarity. No model, no randomness: the same two strings
 * always produce the same score, so a duplicate decision can be re-derived by
 * a reviewer from the stored evidence.
 */

export function jaccardSimilarity(a: string, b: string): number {
  const left = tokenSet(a);
  const right = tokenSet(b);
  if (left.size === 0 || right.size === 0) return 0;
  let intersection = 0;
  for (const token of left) if (right.has(token)) intersection += 1;
  return intersection / (left.size + right.size - intersection);
}

function bigrams(input: string): Set<string> {
  const text = normaliseTitle(input).replace(/ /g, "");
  const grams = new Set<string>();
  for (let index = 0; index < text.length - 1; index += 1) {
    grams.add(text.slice(index, index + 2));
  }
  return grams;
}

export function diceSimilarity(a: string, b: string): number {
  const left = bigrams(a);
  const right = bigrams(b);
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const gram of left) if (right.has(gram)) shared += 1;
  return (2 * shared) / (left.size + right.size);
}

/** Mean of token overlap and character-bigram overlap, rounded to basis points. */
export function similarityBasisPoints(a: string, b: string): number {
  if (normaliseTitle(a) === normaliseTitle(b) && normaliseTitle(a).length > 0)
    return 1000;
  const score = (jaccardSimilarity(a, b) + diceSimilarity(a, b)) / 2;
  return Math.round(score * 1000);
}
