import { formatDate } from '@/lib/money';
import type { AurielaAnswer, OpportunityCitation } from './contract';
import type { RecommendationOutcome } from './recommendations';

const LIMITATION =
  'This is a catalogue search: no AI provider is configured in this environment, so CARAVAN is not generating an explanation.';

function citationFor(record: RecommendationOutcome['records'][number]): OpportunityCitation {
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

/** One sentence built only from fields the record actually publishes. */
function factSentence(record: RecommendationOutcome['records'][number]): string {
  const parts = [`"${record.title}" is published on CARAVAN with a verified record`];
  const closes = formatDate(record.closesAt);
  parts.push(closes ? `closes on ${closes}` : 'states no closing date');
  parts.push(
    record.amountLabel
      ? `and states an award of ${record.amountLabel}`
      : 'and does not state an award amount',
  );
  return `${parts.join(', ')}.`;
}

/**
 * The answer CARAVAN can give without a model: what the search asked for, what
 * the catalogue returned, and what the eligibility engine concluded. Every
 * sentence is derived from a stored record or from the engine's own verdicts, so
 * nothing here can be a fabrication.
 */
export function buildCatalogueAnswer(outcome: RecommendationOutcome): AurielaAnswer {
  if (outcome.strategy === 'clarification') {
    return {
      answer: 'I need one more detail before searching the catalogue.',
      facts: [],
      sourceNotes: [],
      suggestions: [
        'Name a country, a kind of funding or a kind of applicant, for example: grants for an SME in Nigeria.',
      ],
      unknowns: [],
      clarification: outcome.clarification,
      citations: [],
      droppedCitations: 0,
      mode: 'catalogue',
      recommendations: [],
    };
  }

  const filters = outcome.appliedFilters.length
    ? outcome.appliedFilters.join('; ')
    : 'the whole published catalogue';

  if (!outcome.matched) {
    return {
      answer: [
        `Searched ${filters}. No published, verified, open record matched.`,
        LIMITATION,
      ].join(' '),
      facts: [],
      sourceNotes: [],
      suggestions: [
        'Broaden the search: drop the country or the deadline, or try a single funding type such as grants.',
        'Browse the full catalogue to see everything CARAVAN has published.',
      ],
      unknowns: ['No record matched, so there is nothing to check eligibility against.'],
      clarification: null,
      citations: [],
      droppedCitations: 0,
      mode: 'catalogue',
      recommendations: [],
    };
  }

  const count = outcome.recommendations.length;
  const noun = count === 1 ? 'record' : 'records';

  const suggestions: string[] = [];
  if (outcome.profileState === 'no_profile') {
    suggestions.push(
      'Add an applicant profile so CARAVAN can check these records against your circumstances, not just list them.',
    );
  }
  if (outcome.profileState === 'matching_disabled') {
    suggestions.push(
      'Matching is switched off in your profile, so these are search results without an eligibility check.',
    );
  }
  const missingFields = [
    ...new Set(
      outcome.recommendations.flatMap(
        (recommendation) => recommendation.eligibility?.missingProfileFields ?? [],
      ),
    ),
  ];
  if (missingFields.length > 0) {
    suggestions.push(
      `Add ${missingFields.slice(0, 4).join(', ')} to your profile to resolve requirements CARAVAN could not check.`,
    );
  }
  if (outcome.basis === 'eligibility') {
    suggestions.push(
      'Read the official page before applying: CARAVAN checks the stated requirements, not the provider’s decision.',
    );
  }

  const unknowns: string[] = [];
  for (const recommendation of outcome.recommendations) {
    if (!recommendation.amountLabel) {
      unknowns.push(`"${recommendation.title}" does not state an award amount.`);
    }
    if (!recommendation.closesAt) {
      unknowns.push(`"${recommendation.title}" states no closing date.`);
    }
  }
  if (outcome.basis === 'catalogue') {
    unknowns.push(
      'Eligibility was not assessed for these records, because there is no applicant profile to assess them against.',
    );
  }

  return {
    answer: `Searched ${filters}. ${count} published ${noun} matched, ordered by eligibility, sector and deadline. ${LIMITATION}`,
    facts: outcome.records.map((record) => ({
      opportunityId: record.opportunityId,
      statement: factSentence(record),
    })),
    sourceNotes: [],
    suggestions,
    unknowns,
    clarification: null,
    citations: outcome.records.map(citationFor),
    droppedCitations: 0,
    mode: 'catalogue',
    recommendations: outcome.recommendations,
  };
}
