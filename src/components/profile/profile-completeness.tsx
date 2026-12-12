import Link from 'next/link';
import type { ApplicantProfile } from '@/server/db/schema';
import { profileCompleteness } from '@/modules/profiles/service';
import { profileFieldLabel } from '@/modules/eligibility/labels';

export function ProfileCompleteness({ profile }: { profile: ApplicantProfile | null }) {
  if (!profile) {
    return (
      <div className="rounded-sm border border-line bg-ink-900/60 p-5">
        <h2 className="font-display text-lg text-cream">No profile yet</h2>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Nothing is assumed about you. Until you create a profile, CARAVAN cannot compare any
          opportunity against your circumstances.
        </p>
      </div>
    );
  }

  const { percent, missing } = profileCompleteness(profile);

  return (
    <div className="rounded-sm border border-line bg-ink-900/60 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-lg text-cream">Profile completeness</h2>
        <p className="text-sm text-muted-strong">{percent}% of the fields the engine can use</p>
      </div>
      <div
        role="img"
        aria-label={`Profile completeness: ${percent} percent`}
        className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-ink-800"
      >
        <div className="h-full bg-gold-500" style={{ width: `${percent}%` }} />
      </div>
      {missing.length === 0 ? (
        <p className="mt-3 text-sm text-muted">
          Every field the matching engine can use is filled in. Adding more detail does not change
          what a record states.
        </p>
      ) : (
        <>
          <p className="mt-3 text-sm text-muted">
            Missing fields leave some requirements unresolved — they never count against you:
          </p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {missing.slice(0, 8).map((field) => (
              <li
                key={field.key}
                className="rounded-sm border border-line px-2 py-0.5 text-xs text-muted-strong"
              >
                {profileFieldLabel(field.key)}
              </li>
            ))}
          </ul>
        </>
      )}
      {profile.matchingEnabled ? (
        <p className="mt-3 text-xs text-muted">
          Matching is on.{' '}
          <Link href="/matches" className="text-gold-300 hover:text-gold-200">
            See your matches
          </Link>
          .
        </p>
      ) : (
        <p className="mt-3 text-xs text-amber-200">
          Matching is switched off, so this profile is stored but not compared with anything.
        </p>
      )}
    </div>
  );
}
