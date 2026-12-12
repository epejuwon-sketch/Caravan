import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { EmptyState } from '@/components/empty-state';
import { Badge } from '@/components/ui/badge';
import { Field } from '@/components/ui/field';
import {
  ENQUIRY_PAGE_SIZE,
  SALES_ENQUIRY_STATUSES,
  SALES_ENQUIRY_STATUS_LABELS,
  SALES_INBOX_PERMISSION,
  enquiryCounts,
  listEnquiries,
} from '@/modules/billing/enquiries';
import { loadViewer } from '@/modules/identity/current-user';
import { canPlatform } from '@/modules/identity/permissions';
import { getDb } from '@/server/db/client';
import type { SalesEnquiryStatus } from '@/server/db/schema/enums';

export const metadata: Metadata = { title: 'Sales enquiries' };
export const dynamic = 'force-dynamic';

type SearchParams = { status?: string; q?: string; page?: string };

function statusVariant(status: SalesEnquiryStatus) {
  if (status === 'converted') return 'positive' as const;
  if (status === 'declined' || status === 'spam') return 'danger' as const;
  if (status === 'qualified' || status === 'contacted') return 'gold' as const;
  if (status === 'reviewing') return 'warning' as const;
  return 'muted' as const;
}

function parseStatus(value: string | undefined): SalesEnquiryStatus | null {
  return value && (SALES_ENQUIRY_STATUSES as readonly string[]).includes(value)
    ? (value as SalesEnquiryStatus)
    : null;
}

export default async function SalesEnquiriesPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') return <ConfigurationNotice feature="Sales enquiries" />;
  if (viewer.status === 'anonymous') redirect('/sign-in?next=/admin/billing/enquiries');

  if (!canPlatform(viewer.context.user.platformRole, SALES_INBOX_PERMISSION)) {
    return (
      <div className="container-page max-w-xl space-y-4 py-16">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-2xl text-cream">You do not have access</h1>
        <p className="text-sm text-muted">
          The sales inbox holds enquiries from members of the public. It is limited to sales staff.
        </p>
        <Link href="/account" className="text-sm text-gold-300 underline-offset-4 hover:underline">
          Back to your account
        </Link>
      </div>
    );
  }

  const query = await searchParams;
  const status = parseStatus(query.status);
  const search = (query.q ?? '').trim();
  const page = Math.max(Number.parseInt(query.page ?? '1', 10) || 1, 1);

  const db = getDb();
  const actor = viewer.context.actor;
  const [result, counts] = await Promise.all([
    listEnquiries(db, { actor, status, query: search, page }),
    enquiryCounts(db, actor),
  ]);

  const totalPages = Math.max(Math.ceil(result.total / ENQUIRY_PAGE_SIZE), 1);
  const href = (next: { status?: string; page?: number }) => {
    const params = new URLSearchParams();
    if (next.status) params.set('status', next.status);
    if (search) params.set('q', search);
    if (next.page && next.page > 1) params.set('page', String(next.page));
    const suffix = params.toString();
    return suffix ? `/admin/billing/enquiries?${suffix}` : '/admin/billing/enquiries';
  };

  return (
    <div className="container-page max-w-6xl space-y-8 py-12">
      <header className="space-y-2">
        <Link href="/admin/billing" className="text-xs text-gold-300 hover:text-gold-200">
          ← Billing administration
        </Link>
        <h1 className="font-display text-3xl text-cream">Sales enquiries</h1>
        <p className="max-w-2xl text-sm text-muted">
          Every enquiry here was submitted by a person through the public Contact Sales form. These
          are live counts from the database; opening one records an audit event.
        </p>
      </header>

      <div className="flex flex-wrap gap-2">
        <Link
          href={href({})}
          className={`rounded-sm border px-3 py-1.5 text-xs ${
            status === null ? 'border-gold-600/70 text-gold-200' : 'border-line text-muted-strong'
          }`}
        >
          All ({Object.values(counts).reduce((sum, value) => sum + value, 0)})
        </Link>
        {SALES_ENQUIRY_STATUSES.map((value) => (
          <Link
            key={value}
            href={href({ status: value })}
            className={`rounded-sm border px-3 py-1.5 text-xs ${
              status === value
                ? 'border-gold-600/70 text-gold-200'
                : 'border-line text-muted-strong'
            }`}
          >
            {SALES_ENQUIRY_STATUS_LABELS[value]} ({counts[value]})
          </Link>
        ))}
      </div>

      <form method="get" className="flex flex-col gap-3 sm:flex-row sm:items-end">
        {status ? <input type="hidden" name="status" value={status} /> : null}
        <div className="flex-1">
          <Field
            label="Search"
            name="q"
            defaultValue={search}
            placeholder="Name, email or organisation"
          />
        </div>
        <button
          type="submit"
          className="rounded-sm bg-gold-500 px-4 py-2.5 text-sm font-semibold text-ink-950 hover:bg-gold-400"
        >
          Search
        </button>
      </form>

      {result.rows.length === 0 ? (
        <EmptyState
          title="No enquiries match"
          description="Nothing has been submitted that matches this filter. Enquiries appear here as soon as the public form is used."
        />
      ) : (
        <div className="overflow-x-auto rounded-sm border border-line">
          <table className="w-full min-w-[44rem] text-left text-sm">
            <caption className="sr-only">Sales enquiries</caption>
            <thead>
              <tr className="border-b border-line bg-ink-900/80 text-xs text-muted-strong">
                <th scope="col" className="px-4 py-3 font-semibold">
                  Person
                </th>
                <th scope="col" className="px-4 py-3 font-semibold">
                  Organisation
                </th>
                <th scope="col" className="px-4 py-3 font-semibold">
                  Plan interest
                </th>
                <th scope="col" className="px-4 py-3 font-semibold">
                  Status
                </th>
                <th scope="col" className="px-4 py-3 font-semibold">
                  Owner
                </th>
                <th scope="col" className="px-4 py-3 font-semibold">
                  Received
                </th>
              </tr>
            </thead>
            <tbody>
              {result.rows.map((row) => (
                <tr key={row.id} className="border-b border-line/60 last:border-0">
                  <td className="px-4 py-3">
                    <Link
                      href={`/admin/billing/enquiries/${row.id}`}
                      className="text-cream hover:text-gold-200"
                    >
                      {row.name}
                    </Link>
                    <p className="text-xs text-muted">{row.email}</p>
                  </td>
                  <td className="px-4 py-3 text-muted-strong">{row.organisationName ?? '—'}</td>
                  <td className="px-4 py-3 text-muted-strong">{row.planInterest}</td>
                  <td className="px-4 py-3">
                    <Badge variant={statusVariant(row.status)}>
                      {SALES_ENQUIRY_STATUS_LABELS[row.status]}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 text-muted-strong">
                    {row.assignedToName ?? 'Unassigned'}
                  </td>
                  <td className="px-4 py-3 text-xs text-muted">
                    {row.createdAt.toISOString().slice(0, 10)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {totalPages > 1 ? (
        <nav aria-label="Pagination" className="flex items-center justify-between text-sm">
          <span className="text-xs text-muted">
            Page {result.page} of {totalPages} · {result.total} enquiries
          </span>
          <div className="flex gap-3">
            {result.page > 1 ? (
              <Link
                href={href({ status: status ?? undefined, page: result.page - 1 })}
                className="text-gold-300 hover:text-gold-200"
              >
                ← Newer
              </Link>
            ) : null}
            {result.page < totalPages ? (
              <Link
                href={href({ status: status ?? undefined, page: result.page + 1 })}
                className="text-gold-300 hover:text-gold-200"
              >
                Older →
              </Link>
            ) : null}
          </div>
        </nav>
      ) : null}
    </div>
  );
}
