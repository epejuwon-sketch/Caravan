import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { Badge } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import { loadViewer } from '@/modules/identity/current-user';
import { loadPartnerApplication } from '@/modules/provider/partners';
import { APPLICATION_STATUS_LABELS } from '@/modules/workspace/status';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Shared application' };
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function SharedApplicationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return <ConfigurationNotice feature="Partner access" />;

  const { id } = await params;
  if (viewer.status === 'anonymous') redirect(`/sign-in?next=/partners/${id}`);
  if (!UUID.test(id)) notFound();

  const db = getDb();
  const view = await loadPartnerApplication(db, { actor: viewer.context.actor, applicationId: id });
  if (!view) notFound();

  return (
    <div className="container-page max-w-3xl space-y-8 py-12">
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <Link href="/partners" className="hover:text-gold-300">
            Shared records
          </Link>
          <span>/</span>
          <span>{view.applicantName}</span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-display text-3xl text-cream">{view.applicantName}</h1>
          <Badge>
            {APPLICATION_STATUS_LABELS[view.status as keyof typeof APPLICATION_STATUS_LABELS] ??
              view.status}
          </Badge>
        </div>
        <p className="text-sm text-muted">
          {view.opportunityTitle}
          {view.submittedAt
            ? ` · submitted ${view.submittedAt.toISOString().slice(0, 10)}`
            : ' · not submitted yet'}
        </p>
      </header>

      <p className="rounded-xl border border-line bg-white/[0.02] p-4 text-sm text-muted">
        This record was shared read-only by the organisation that owns the programme. Internal notes
        and provider decisions are not included, and you cannot change anything here.
      </p>

      <FormSection title="Documents" description="Files attached to this application.">
        {view.documents.length === 0 ? (
          <p className="text-sm text-muted">No document has been attached.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {view.documents.map((document) => (
              <li key={document.id} className="flex items-center justify-between gap-3">
                <span className="text-cream">{document.fileName}</span>
                <span className="text-xs text-muted">{document.category.replace(/_/g, ' ')}</span>
              </li>
            ))}
          </ul>
        )}
      </FormSection>
    </div>
  );
}
