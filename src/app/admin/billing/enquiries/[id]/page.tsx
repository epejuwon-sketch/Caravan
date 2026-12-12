import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import {
  EnquiryAssignForm,
  EnquiryNoteForm,
  EnquiryStatusForm,
} from '@/components/admin/sales-enquiry-forms';
import { Badge } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import {
  SALES_ENQUIRY_STATUS_LABELS,
  SALES_INBOX_PERMISSION,
  allowedTransitions,
  listSalesStaff,
  loadEnquiry,
} from '@/modules/billing/enquiries';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { canPlatform } from '@/modules/identity/permissions';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Sales enquiry' };
export const dynamic = 'force-dynamic';

export default async function SalesEnquiryPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return <ConfigurationNotice feature="Sales enquiries" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/admin/billing/enquiries');

  const { id } = await params;
  if (!canPlatform(viewer.context.user.platformRole, SALES_INBOX_PERMISSION)) {
    return (
      <div className="container-page max-w-xl space-y-4 py-16">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-2xl text-cream">You do not have access</h1>
        <p className="text-sm text-muted">The sales inbox is limited to sales staff.</p>
        <Link href="/account" className="text-sm text-gold-300 underline-offset-4 hover:underline">
          Back to your account
        </Link>
      </div>
    );
  }

  const db = getDb();
  const actor = viewer.context.actor;
  const detail = await loadEnquiry(db, { actor, enquiryId: id });
  if (!detail) notFound();

  const [csrfToken, staff] = await Promise.all([getCsrfToken(), listSalesStaff(db, actor)]);
  const { enquiry, notes, events, assignedToName } = detail;
  const transitions = allowedTransitions(enquiry.status);

  return (
    <div className="container-page max-w-4xl space-y-8 py-12">
      <header className="space-y-2">
        <Link href="/admin/billing/enquiries" className="text-xs text-gold-300 hover:text-gold-200">
          ← Sales enquiries
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-display text-3xl text-cream">{enquiry.name}</h1>
          <Badge variant="muted">{SALES_ENQUIRY_STATUS_LABELS[enquiry.status]}</Badge>
          {assignedToName ? <Badge variant="gold">{assignedToName}</Badge> : null}
        </div>
        <p className="text-sm text-muted">
          Received {enquiry.createdAt.toISOString().slice(0, 16).replace('T', ' ')} UTC · source{' '}
          {enquiry.source}
        </p>
      </header>

      <FormSection
        title="Enquiry"
        description="Exactly what the person submitted. Nothing here is enriched or inferred."
      >
        <dl className="grid gap-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted">Email</dt>
            <dd className="text-cream">{enquiry.email}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Organisation</dt>
            <dd className="text-cream">{enquiry.organisationName ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Organisation type</dt>
            <dd className="text-cream">{enquiry.organisationType ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Country</dt>
            <dd className="text-cream">{enquiry.countryCode ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Plan interest</dt>
            <dd className="text-cream">{enquiry.planInterest}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Seats</dt>
            <dd className="text-cream">{enquiry.seats ?? '—'}</dd>
          </div>
        </dl>
        {enquiry.message ? (
          <div className="mt-5">
            <p className="text-xs text-muted">Message</p>
            <p className="mt-1 text-sm whitespace-pre-wrap text-cream">{enquiry.message}</p>
          </div>
        ) : null}
      </FormSection>

      <div className="grid gap-6 md:grid-cols-2">
        <FormSection title="Status" description="Each move is recorded with who made it and when.">
          {transitions.length === 0 ? (
            <p className="text-sm text-muted">No further moves are defined from this status.</p>
          ) : (
            <EnquiryStatusForm
              csrfToken={csrfToken}
              enquiryId={enquiry.id}
              current={SALES_ENQUIRY_STATUS_LABELS[enquiry.status]}
              options={transitions.map((value) => ({
                value,
                label: SALES_ENQUIRY_STATUS_LABELS[value],
              }))}
            />
          )}
        </FormSection>

        <FormSection title="Owner" description="Who is following this enquiry up.">
          <EnquiryAssignForm
            csrfToken={csrfToken}
            enquiryId={enquiry.id}
            staff={staff}
            assignedToUserId={enquiry.assignedToUserId}
          />
        </FormSection>
      </div>

      <FormSection
        title="Internal notes"
        description="Staff only. Notes are never shown to the person who sent the enquiry."
      >
        <EnquiryNoteForm csrfToken={csrfToken} enquiryId={enquiry.id} />
        {notes.length === 0 ? (
          <p className="mt-5 text-sm text-muted">No notes yet.</p>
        ) : (
          <ul className="mt-5 space-y-3">
            {notes.map((note) => (
              <li key={note.id} className="rounded-sm border border-line bg-ink-900/60 p-3">
                <p className="text-sm whitespace-pre-wrap text-cream">{note.body}</p>
                <p className="mt-2 text-xs text-muted">
                  {note.authorName ?? 'Former staff member'} ·{' '}
                  {note.createdAt.toISOString().slice(0, 16).replace('T', ' ')} UTC
                </p>
              </li>
            ))}
          </ul>
        )}
      </FormSection>

      <FormSection title="History" description="Append-only. Nothing in this list can be edited.">
        {events.length === 0 ? (
          <p className="text-sm text-muted">No history recorded.</p>
        ) : (
          <ol className="space-y-2 text-sm">
            {events.map((event) => (
              <li key={event.id} className="flex flex-wrap items-baseline gap-2 text-muted">
                <span className="text-xs text-muted-strong">
                  {event.createdAt.toISOString().slice(0, 16).replace('T', ' ')}
                </span>
                <span className="text-cream">{event.kind.replace(/_/g, ' ')}</span>
                {event.fromStatus && event.toStatus ? (
                  <span className="text-xs">
                    {SALES_ENQUIRY_STATUS_LABELS[event.fromStatus]} →{' '}
                    {SALES_ENQUIRY_STATUS_LABELS[event.toStatus]}
                  </span>
                ) : null}
                <span className="text-xs">{event.actorName ?? 'system'}</span>
              </li>
            ))}
          </ol>
        )}
      </FormSection>
    </div>
  );
}
