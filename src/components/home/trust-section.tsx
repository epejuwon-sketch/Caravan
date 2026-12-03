import Link from "next/link";

const RECORD_FIELDS: readonly [string, string][] = [
  ["Funder", "The organisation that runs the programme, not an aggregator."],
  ["Official source", "A link to the funder's own page for the programme."],
  ["Funding structure", "Grant, loan, prize or equity — stated plainly, with currency."],
  ["Eligibility", "Geography, applicant type and the criteria the funder states."],
  ["Dates", "Opening and closing dates, including time zone where published."],
  ["Documents", "What the application actually requires."],
  ["Evidence", "A stored snapshot of the source and the date it was checked."],
  ["Status", "Discovered, under review, verified, published, expired or withdrawn."],
];

export function TrustSection() {
  return (
    <div className="grid gap-10 lg:grid-cols-[0.9fr_1.1fr]">
      <div>
        <p className="text-sm leading-relaxed text-caravan-muted">
          &ldquo;Verified&rdquo; has one meaning at CARAVAN: a named human reviewer has
          checked the record against the funder&rsquo;s own published information, and the
          evidence is stored. Automated discovery can create a lead, but it can never
          publish a listing.
        </p>
        <p className="mt-4 text-sm leading-relaxed text-caravan-muted">
          When a funder changes its terms, the record is re-checked and downgraded if
          needed. Expired and withdrawn programmes stay visible as expired or withdrawn,
          so nobody applies to a closed scheme believing it is open.
        </p>
        <p className="mt-4 text-sm leading-relaxed text-caravan-muted">
          CARAVAN never invents an opportunity, a funder, an amount or a deadline. If a
          detail is unknown, it is shown as unknown rather than guessed.
        </p>
        <p className="mt-6">
          <Link
            href="/how-it-works#verification"
            className="text-sm font-semibold text-caravan-gold no-underline hover:text-caravan-gold-bright"
          >
            Read the full verification approach
          </Link>
        </p>
      </div>

      <div className="rounded-[var(--radius-card)] border border-caravan-line bg-caravan-charcoal p-6">
        <p className="text-xs tracking-[0.16em] text-caravan-gold uppercase">
          Every published record carries
        </p>
        <dl className="mt-5 space-y-4">
          {RECORD_FIELDS.map(([term, description]) => (
            <div key={term} className="grid gap-1 sm:grid-cols-[9rem_1fr] sm:gap-4">
              <dt className="text-sm font-medium text-caravan-ink">{term}</dt>
              <dd className="text-sm leading-relaxed text-caravan-muted">
                {description}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
