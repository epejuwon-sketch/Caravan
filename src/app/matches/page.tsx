import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { EmptyState } from '@/components/empty-state';
import { MatchCard } from '@/components/matches/match-card';
import { ButtonLink } from '@/components/ui/button-link';
import { loadViewer } from '@/modules/identity/current-user';
import { loadMatchView } from '@/modules/eligibility/service';
import { loadProfileReference } from '@/modules/profiles/reference';
import { FUNDING_TYPE_LABELS, SELECTABLE_FUNDING_TYPES } from '@/modules/opportunities/labels';
import type { FundingType } from '@/server/db/schema/enums';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Matches' };
export const dynamic = 'force-dynamic';

type MatchSearchParams = {
  fundingType?: string;
  country?: string;
  closesWithin?: string;
  showConflicts?: string;
};

const CLOSING_WINDOWS = [
  { value: '', label: 'Any deadline' },
  { value: '30', label: 'Closing in 30 days' },
  { value: '90', label: 'Closing in 90 days' },
];

function parseFilters(params: MatchSearchParams): {
  fundingType?: FundingType;
  countryCode?: string;
  closesWithinDays?: number;
  includeConflicts: boolean;
} {
  const fundingType = (SELECTABLE_FUNDING_TYPES as readonly string[]).includes(
    params.fundingType ?? '',
  )
    ? (params.fundingType as FundingType)
    : undefined;

  const countryCode = /^[A-Za-z]{2}$/.test(params.country ?? '')
    ? (params.country as string).toUpperCase()
    : undefined;

  const closesWithinDays = ['30', '90'].includes(params.closesWithin ?? '')
    ? Number(params.closesWithin)
    : undefined;

  return {
    fundingType,
    countryCode,
    closesWithinDays,
    includeConflicts: params.showConflicts === '1',
  };
}

export default async function MatchesPage({
  searchParams,
}: {
  searchParams: Promise<MatchSearchParams>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Eligibility matching" />;
  }
  if (viewer.status === 'anonymous') {
    redirect('/sign-in?next=/matches');
  }

  const params = await searchParams;
  const filters = parseFilters(params);

  const db = getDb();
  const [view, reference] = await Promise.all([
    loadMatchView(db, viewer.context.actor, { filters }),
    loadProfileReference(db),
  ]);

  if (view.status === 'no_profile') {
    return (
      <div className="container-page py-12">
        <EmptyState
          title="Create a profile to see matches"
          description="Matching compares your circumstances against the requirements each verified record states. Nothing is assumed about you until you enter it."
          action={<ButtonLink href="/profile">Create applicant profile</ButtonLink>}
        />
      </div>
    );
  }

  if (view.status === 'matching_disabled') {
    return (
      <div className="container-page space-y-6 py-12">
        <header className="space-y-2">
          <p className="eyebrow">Personalised funding</p>
          <h1 className="font-display text-3xl text-cream">Matching is switched off</h1>
        </header>
        <p className="max-w-2xl text-sm text-muted">
          Your profile is stored, but you asked CARAVAN not to compare it with opportunities. Turn
          matching back on in your profile when you want matches.
        </p>
        <ButtonLink href="/profile">Open profile</ButtonLink>
      </div>
    );
  }

  const { results, savedOpportunityIds } = view;
  const recommended = results.filter((result) => result.evaluation.outcome !== 'conflicts');
  const conflicts = results.filter((result) => result.evaluation.outcome === 'conflicts');
  const visible = filters.includeConflicts ? results : recommended;

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-2">
        <p className="eyebrow">Personalised funding</p>
        <h1 className="font-display text-3xl text-cream">Opportunities that may fit</h1>
        <p className="max-w-2xl text-sm text-muted">
          Every result is a published, verified record compared against your profile by a fixed set
          of rules. A match is not an eligibility decision and never a promise of funding.
        </p>
      </header>

      <form
        method="get"
        className="grid gap-4 rounded-sm border border-line bg-ink-900/60 p-5 sm:grid-cols-2 lg:grid-cols-4"
      >
        <label className="space-y-1.5 text-xs font-semibold tracking-wide text-muted-strong">
          Funding type
          <select
            name="fundingType"
            defaultValue={params.fundingType ?? ''}
            className="w-full rounded-sm border border-line bg-ink-900 px-3 py-2.5 text-sm text-cream"
          >
            <option value="">Any funding type</option>
            {SELECTABLE_FUNDING_TYPES.map((type) => (
              <option key={type} value={type}>
                {FUNDING_TYPE_LABELS[type]}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1.5 text-xs font-semibold tracking-wide text-muted-strong">
          Country
          <select
            name="country"
            defaultValue={params.country ?? ''}
            className="w-full rounded-sm border border-line bg-ink-900 px-3 py-2.5 text-sm text-cream"
          >
            <option value="">Any country</option>
            {reference.countries.map((country) => (
              <option key={country.value} value={country.value}>
                {country.label}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1.5 text-xs font-semibold tracking-wide text-muted-strong">
          Deadline
          <select
            name="closesWithin"
            defaultValue={params.closesWithin ?? ''}
            className="w-full rounded-sm border border-line bg-ink-900 px-3 py-2.5 text-sm text-cream"
          >
            {CLOSING_WINDOWS.map((window) => (
              <option key={window.value} value={window.value}>
                {window.label}
              </option>
            ))}
          </select>
        </label>

        <div className="flex flex-col justify-end gap-2">
          <label className="flex items-center gap-2 text-sm text-cream">
            <input
              type="checkbox"
              name="showConflicts"
              value="1"
              defaultChecked={filters.includeConflicts}
              className="h-4 w-4 rounded-sm border border-line bg-ink-900 accent-gold-500"
            />
            Include records you do not currently meet
          </label>
          <button
            type="submit"
            className="rounded-sm bg-gold-500 px-4 py-2.5 text-sm font-semibold text-ink-950 hover:bg-gold-400"
          >
            Apply filters
          </button>
        </div>
      </form>

      {visible.length === 0 ? (
        <EmptyState
          title="No suitable verified opportunity found"
          description="No published, verified record that CARAVAN can evaluate matches these filters and your profile right now. That is a real result, not a placeholder: CARAVAN will not invent an opportunity to fill the page. Try widening the filters, or check the public catalogue."
          action={<ButtonLink href="/opportunities">Browse the catalogue</ButtonLink>}
        />
      ) : (
        <ul className="grid gap-5 md:grid-cols-2">
          {visible.map((result) => (
            <li key={result.opportunity.id}>
              <MatchCard result={result} />
            </li>
          ))}
        </ul>
      )}

      {!filters.includeConflicts && conflicts.length > 0 ? (
        <p className="text-sm text-muted">
          {conflicts.length} record{conflicts.length === 1 ? '' : 's'} failed a stated requirement
          and
          {conflicts.length === 1 ? ' is' : ' are'} hidden.{' '}
          <Link
            href={`/matches?showConflicts=1${params.fundingType ? `&fundingType=${params.fundingType}` : ''}${params.country ? `&country=${params.country}` : ''}`}
            className="text-gold-300 hover:text-gold-200"
          >
            Show them and read why
          </Link>
          .
        </p>
      ) : null}

      <p className="text-xs text-muted">
        Evaluated {view.evaluatedAt.toISOString().replace('T', ' ').slice(0, 16)} UTC ·{' '}
        {savedOpportunityIds.length} of these saved ·{' '}
        <Link href="/profile" className="text-gold-300 hover:text-gold-200">
          Update your profile
        </Link>
      </p>
    </div>
  );
}
