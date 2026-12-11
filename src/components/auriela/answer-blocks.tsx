import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { formatDate } from '@/lib/money';
import type { AurielaAnswer, OpportunityCitation } from '@/modules/auriela/contract';

function CitationChip({ citation }: { citation: OpportunityCitation }) {
  return (
    <Link
      href={`/opportunities/${citation.slug}`}
      className="inline-flex items-center gap-1 rounded-sm border border-gold-600/60 px-2 py-0.5 text-[0.6875rem] text-gold-200 transition-colors hover:border-gold-400"
    >
      {citation.title}
    </Link>
  );
}

function FactList({
  items,
  citations,
  emptyLabel,
}: {
  items: { opportunityId: string; statement: string }[];
  citations: OpportunityCitation[];
  emptyLabel: string;
}) {
  if (items.length === 0) {
    return <p className="text-sm text-muted">{emptyLabel}</p>;
  }

  const byId = new Map(citations.map((citation) => [citation.opportunityId, citation]));

  return (
    <ul className="space-y-2">
      {items.map((item, index) => {
        const citation = byId.get(item.opportunityId);
        return (
          <li key={`${item.opportunityId}-${index}`} className="text-sm leading-relaxed text-cream">
            {item.statement} {citation ? <CitationChip citation={citation} /> : null}
          </li>
        );
      })}
    </ul>
  );
}

function Block({
  title,
  tone,
  description,
  children,
}: {
  title: string;
  tone: 'verified' | 'source' | 'explanation' | 'suggestion' | 'unknown';
  description?: string;
  children: React.ReactNode;
}) {
  const toneClass =
    tone === 'verified'
      ? 'border-emerald-700/50 bg-emerald-500/5'
      : tone === 'source'
        ? 'border-line bg-ink-900'
        : tone === 'suggestion'
          ? 'border-amber-700/40 bg-amber-500/5'
          : tone === 'unknown'
            ? 'border-line bg-ink-950'
            : 'border-gold-700/40 bg-gold-500/5';

  return (
    <section className={`rounded-sm border px-4 py-3 ${toneClass}`}>
      <h4 className="mb-1.5 text-xs font-semibold tracking-wide text-muted-strong uppercase">
        {title}
      </h4>
      {description ? <p className="mb-2 text-xs text-muted">{description}</p> : null}
      {children}
    </section>
  );
}

/**
 * Renders a stored answer. Each block carries its own label so a suggestion can
 * never be mistaken for a verified fact, and every factual statement links to the
 * CARAVAN record and its original source.
 */
export function AnswerBlocks({ answer }: { answer: AurielaAnswer }) {
  const sources = answer.citations;

  return (
    <div className="space-y-3">
      <Block
        title="AURIELA explanation"
        tone="explanation"
        description="Generated text. Read it together with the verified facts below."
      >
        <p className="text-sm leading-relaxed whitespace-pre-line text-cream">{answer.answer}</p>
      </Block>

      {answer.clarification ? (
        <Block title="One question before I continue" tone="source">
          <p className="text-sm text-cream">{answer.clarification}</p>
        </Block>
      ) : null}

      <Block
        title="Verified on CARAVAN"
        tone="verified"
        description="Stated by a record that CARAVAN staff verified against the provider's own publication."
      >
        <FactList
          items={answer.facts}
          citations={sources}
          emptyLabel="No verified statement from a CARAVAN record supports this answer."
        />
      </Block>

      <Block
        title="From the source record"
        tone="source"
        description="Taken from the stored description or eligibility text, not from the provider's live site."
      >
        <FactList
          items={answer.sourceNotes}
          citations={sources}
          emptyLabel="Nothing further was quoted from the source record."
        />
      </Block>

      <Block
        title="Suggestions"
        tone="suggestion"
        description="AURIELA's advice. This is not a funding commitment, an eligibility decision or a deadline guarantee."
      >
        {answer.suggestions.length === 0 ? (
          <p className="text-sm text-muted">No suggestions for this question.</p>
        ) : (
          <ul className="list-disc space-y-1 pl-5 text-sm text-cream">
            {answer.suggestions.map((suggestion) => (
              <li key={suggestion}>{suggestion}</li>
            ))}
          </ul>
        )}
      </Block>

      <Block
        title="Not stated in the verified record"
        tone="unknown"
        description="Missing information is not a negative answer. Check the official source before relying on it."
      >
        {answer.unknowns.length === 0 ? (
          <p className="text-sm text-muted">Nothing was flagged as missing.</p>
        ) : (
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-strong">
            {answer.unknowns.map((unknown) => (
              <li key={unknown}>{unknown}</li>
            ))}
          </ul>
        )}
      </Block>

      {sources.length > 0 ? (
        <Block title="Sources used" tone="source">
          <ul className="space-y-2">
            {sources.map((citation) => (
              <li key={citation.opportunityId} className="text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href={`/opportunities/${citation.slug}`}
                    className="font-medium text-cream hover:text-gold-200"
                  >
                    {citation.title}
                  </Link>
                  <Badge variant="positive">Verified</Badge>
                  {citation.lastVerifiedAt ? (
                    <span className="text-xs text-muted">
                      Last verified {formatDate(citation.lastVerifiedAt) ?? 'unknown'}
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 text-xs text-muted">
                  {citation.sourceName ? `Source: ${citation.sourceName}. ` : ''}
                  <a
                    href={citation.officialUrl}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="decoration-gold-700 text-gold-300 underline underline-offset-2 hover:text-gold-200"
                  >
                    Official application page
                  </a>
                  {citation.sourceUrl ? (
                    <>
                      {' · '}
                      <a
                        href={citation.sourceUrl}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="decoration-gold-700 text-gold-300 underline underline-offset-2 hover:text-gold-200"
                      >
                        Original publication
                      </a>
                    </>
                  ) : null}
                </p>
              </li>
            ))}
          </ul>
        </Block>
      ) : null}
    </div>
  );
}
