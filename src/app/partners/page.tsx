import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { EmptyState } from '@/components/empty-state';
import { Badge } from '@/components/ui/badge';
import { ButtonLink } from '@/components/ui/button-link';
import { FormSection } from '@/components/ui/field';
import { loadViewer } from '@/modules/identity/current-user';
import { listPartnerGrantsForActor } from '@/modules/provider/access';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Partner access' };
export const dynamic = 'force-dynamic';

export default async function PartnersPage() {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return <ConfigurationNotice feature="Partner access" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/partners');

  const db = getDb();
  const grants = await listPartnerGrantsForActor(db, viewer.context.actor);

  return (
    <div className="container-page max-w-4xl space-y-8 py-12">
      <header className="space-y-3">
        <p className="eyebrow">Partners</p>
        <h1 className="font-display text-3xl text-cream">Records shared with you</h1>
        <p className="max-w-2xl text-sm text-muted">
          Another organisation can share one programme or one application with you, read-only. A
          grant is the only way to see another organisation’s record, it can expire, and the owner
          can revoke it at any time.
        </p>
      </header>

      {grants.length === 0 ? (
        <EmptyState
          title="Nothing shared with you"
          description="When a funding provider or partner shares a record with one of your organisations, it appears here."
          action={<ButtonLink href="/organisations">Open organisations</ButtonLink>}
        />
      ) : (
        <ul className="space-y-3">
          {grants.map((grant) => (
            <li key={grant.id} className="rounded-xl border border-line bg-white/[0.02] p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-display text-lg text-cream">{grant.grantorName}</p>
                  <p className="text-xs text-muted">Shared a {grant.scope}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {grant.expiresAt ? (
                    <Badge>Expires {grant.expiresAt.toISOString().slice(0, 10)}</Badge>
                  ) : null}
                </div>
              </div>
              {grant.note ? <p className="mt-3 text-sm text-muted">{grant.note}</p> : null}
              <div className="mt-3 flex flex-wrap items-center gap-4">
                {grant.scope === 'application' && grant.applicationId ? (
                  <Link
                    href={`/partners/${grant.applicationId}`}
                    className="text-sm text-gold-300 underline-offset-4 hover:underline"
                  >
                    Open the shared application
                  </Link>
                ) : null}
                {grant.opportunityId ? (
                  <Link
                    href={`/opportunities`}
                    className="text-sm text-muted underline-offset-4 hover:underline"
                  >
                    Programme details
                  </Link>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      <FormSection
        title="What a partner grant allows"
        description="Read-only by design. A partner cannot decide, message an applicant or change anything."
      >
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
          <li>
            Read one shared application: applicant name, status, submission date and documents.
          </li>
          <li>Internal notes and provider decisions are never included.</li>
          <li>Access ends when the owner revokes the grant or the expiry date passes.</li>
        </ul>
        {viewer.status === 'authenticated' ? (
          <p className="mt-4 text-xs text-muted">
            Revoking is done by the organisation that granted access, from its programme or
            application page.
          </p>
        ) : null}
      </FormSection>
    </div>
  );
}
