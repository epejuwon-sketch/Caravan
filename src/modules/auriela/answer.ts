import { z } from 'zod';
import { RECOMMENDATION_STATUS_LABELS } from './labels';
import {
  AURIELA_LIMITS,
  type AnswerRecommendation,
  type AurielaAnswer,
  type GroundedFact,
  type OpportunityCitation,
  type RetrievedRecord,
} from './contract';

/** Shape requested from the model. Anything else is rejected, not repaired by guesswork. */
export const modelAnswerSchema = z.object({
  answer: z.string().trim().min(1).max(4_000),
  facts: z
    .array(
      z.object({
        opportunityId: z.string().trim().min(1).max(64),
        statement: z.string().trim().min(1).max(500),
      }),
    )
    .max(10)
    .default([]),
  sourceNotes: z
    .array(
      z.object({
        opportunityId: z.string().trim().min(1).max(64),
        statement: z.string().trim().min(1).max(500),
      }),
    )
    .max(10)
    .default([]),
  suggestions: z.array(z.string().trim().min(1).max(400)).max(8).default([]),
  unknowns: z.array(z.string().trim().min(1).max(400)).max(8).default([]),
  clarification: z.string().trim().max(300).nullish(),
});

export type ModelAnswer = z.infer<typeof modelAnswerSchema>;

function citationFor(record: RetrievedRecord): OpportunityCitation {
  return {
    opportunityId: record.opportunityId,
    slug: record.slug,
    title: record.title,
    officialUrl: record.officialUrl,
    sourceName: record.sourceName,
    sourceUrl: record.sourceUrl,
    lastVerifiedAt: record.lastVerifiedAt,
    verificationStatus: record.verificationStatus,
  };
}

/**
 * Converts the model's payload into a stored answer, dropping every statement
 * that cites a record it was not given. A citation the model invented can never
 * reach the interface, and the drop is counted so it is visible in audit.
 */
export function assembleAnswer(payload: ModelAnswer, records: RetrievedRecord[]): AurielaAnswer {
  const byId = new Map(records.map((record) => [record.opportunityId, record]));
  let dropped = 0;

  const keepGrounded = (items: { opportunityId: string; statement: string }[]): GroundedFact[] => {
    const kept: GroundedFact[] = [];
    for (const item of items) {
      if (!byId.has(item.opportunityId)) {
        dropped += 1;
        continue;
      }
      kept.push({ opportunityId: item.opportunityId, statement: item.statement });
    }
    return kept;
  };

  const facts = keepGrounded(payload.facts);
  const sourceNotes = keepGrounded(payload.sourceNotes);

  const referenced = new Set([...facts, ...sourceNotes].map((item) => item.opportunityId));
  const citations = records
    .filter((record) => referenced.has(record.opportunityId))
    .map(citationFor);

  return {
    answer: payload.answer.slice(0, AURIELA_LIMITS.answerMaxLength),
    facts,
    sourceNotes,
    suggestions: payload.suggestions,
    unknowns: payload.unknowns,
    clarification: payload.clarification?.trim() ? payload.clarification.trim() : null,
    citations,
    droppedCitations: dropped,
  };
}

/**
 * Recommendations are built by CARAVAN, not by the model, so this is belt and
 * braces: a record that is no longer in the retrieved set, or a card with no
 * title, is dropped rather than rendered.
 */
function validateRecommendations(
  recommendations: AnswerRecommendation[] | undefined,
  records: RetrievedRecord[],
): AnswerRecommendation[] {
  if (!recommendations || recommendations.length === 0) return [];
  const byId = new Map(records.map((record) => [record.opportunityId, record]));

  return recommendations.flatMap((recommendation) => {
    const record = byId.get(recommendation.opportunityId);
    if (!record) return [];
    return [
      {
        ...recommendation,
        title: record.title,
        slug: record.slug,
        officialUrl: record.officialUrl,
        sourceName: record.sourceName,
        sourceUrl: record.sourceUrl,
        lastVerifiedAt: record.lastVerifiedAt,
        verificationStatus: record.verificationStatus,
        reasons: recommendation.reasons.slice(0, 4).map((reason) => reason.slice(0, 300)),
      },
    ];
  });
}

/**
 * Re-validates a provider's answer against the records it was given. The adapter
 * already assembles its own answer, but this runs for every provider, so a new
 * adapter cannot skip the citation rule by forgetting to call `assembleAnswer`.
 */
export function validateAnswer(answer: AurielaAnswer, records: RetrievedRecord[]): AurielaAnswer {
  const byId = new Map(records.map((record) => [record.opportunityId, record]));
  let dropped = 0;

  const keep = (items: GroundedFact[]): GroundedFact[] =>
    items.filter((item) => {
      if (byId.has(item.opportunityId)) return true;
      dropped += 1;
      return false;
    });

  const facts = keep(answer.facts);
  const sourceNotes = keep(answer.sourceNotes);
  const referenced = new Set([
    ...facts.map((item) => item.opportunityId),
    ...sourceNotes.map((item) => item.opportunityId),
    // A recommendation is a record CARAVAN itself retrieved and displayed, so it is
    // always a source for this answer, whether or not the model cited it.
    ...(answer.recommendations ?? []).map((item) => item.opportunityId),
  ]);

  const claimed = answer.citations.filter((citation) => !byId.has(citation.opportunityId)).length;

  return {
    ...answer,
    facts,
    sourceNotes,
    citations: records.filter((record) => referenced.has(record.opportunityId)).map(citationFor),
    droppedCitations: answer.droppedCitations + dropped + claimed,
    recommendations: validateRecommendations(answer.recommendations, records),
  };
}

/** Plain-text rendering stored alongside the structured answer. */
export function renderAnswerText(answer: AurielaAnswer): string {
  const lines: string[] = [answer.answer];

  if (answer.recommendations && answer.recommendations.length > 0) {
    lines.push('', 'Recommendations:');
    answer.recommendations.forEach((recommendation, index) => {
      const status = recommendation.eligibility
        ? ` — ${RECOMMENDATION_STATUS_LABELS[recommendation.eligibility.status]}`
        : '';
      lines.push(`${index + 1}. ${recommendation.title}${status}`);
    });
  }

  if (answer.clarification) {
    lines.push('', `Question: ${answer.clarification}`);
  }
  if (answer.suggestions.length > 0) {
    lines.push('', 'Suggestions:', ...answer.suggestions.map((item) => `- ${item}`));
  }
  if (answer.unknowns.length > 0) {
    lines.push(
      '',
      'Not stated in the verified record:',
      ...answer.unknowns.map((item) => `- ${item}`),
    );
  }

  return lines.join('\n').slice(0, AURIELA_LIMITS.answerMaxLength);
}
