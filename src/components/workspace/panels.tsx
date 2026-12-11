import Link from 'next/link';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { deadlineLabel, deadlineState, remainingLabel } from '@/modules/workspace/deadlines';
import { formatFileSize } from '@/modules/workspace/labels';
import {
  APPLICATION_STATUS_LABELS,
  statusGroup,
  type ApplicationStatusValue,
} from '@/modules/workspace/status';
import type { ApplicationSummary, DocumentSummary } from '@/modules/workspace/applications';

const STATUS_VARIANTS: Record<ApplicationStatusValue, BadgeVariant> = {
  draft: 'muted',
  preparing: 'gold',
  ready_for_review: 'warning',
  submitted: 'positive',
  under_review: 'positive',
  shortlisted: 'positive',
  awarded: 'positive',
  rejected: 'muted',
  withdrawn: 'muted',
  archived: 'muted',
};

export function StatusBadge({ status }: { status: string }) {
  const value = status as ApplicationStatusValue;
  return (
    <Badge variant={STATUS_VARIANTS[value] ?? 'muted'}>
      {APPLICATION_STATUS_LABELS[value] ?? status}
    </Badge>
  );
}

export function DeadlineChip({
  closesAt,
  timeZone,
  now,
}: {
  closesAt: Date | null;
  timeZone: string | null;
  now: Date;
}) {
  const state = deadlineState(closesAt, now);
  const variant: BadgeVariant =
    state === 'past'
      ? 'danger'
      : state === 'due_soon'
        ? 'warning'
        : state === 'open'
          ? 'muted'
          : 'muted';

  return (
    <Badge variant={variant}>
      {closesAt
        ? `${remainingLabel(closesAt, now)} · ${deadlineLabel(closesAt, timeZone)}`
        : 'No closing date stated'}
    </Badge>
  );
}

export function ApplicationCard({
  application,
  now,
}: {
  application: ApplicationSummary;
  now: Date;
}) {
  return (
    <article className="flex h-full flex-col gap-3 rounded-sm border border-line bg-ink-900 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={application.status} />
        <Badge variant="muted">{statusGroup(application.status as ApplicationStatusValue)}</Badge>
      </div>

      <div className="space-y-1">
        <h3 className="font-display text-lg leading-snug text-cream">
          <Link href={`/workspace/${application.id}`} className="hover:text-gold-200">
            {application.title}
          </Link>
        </h3>
        <p className="text-sm text-muted">{application.providerName ?? 'Provider not recorded'}</p>
      </div>

      <div className="mt-auto space-y-2 pt-2">
        <DeadlineChip
          closesAt={application.closesAt}
          timeZone={application.deadlineTimezone}
          now={now}
        />
        {application.publicationStatus !== 'published' ? (
          <p className="text-xs text-amber-200">
            This record is no longer published. Your application and its work are kept.
          </p>
        ) : null}
        <Link
          href={`/workspace/${application.id}`}
          className="block text-xs text-gold-300 hover:text-gold-200"
        >
          Open workspace →
        </Link>
      </div>
    </article>
  );
}

export function DocumentRow({
  document,
  showApplication,
}: {
  document: DocumentSummary & { applicationTitle?: string | null };
  showApplication?: boolean;
}) {
  return (
    <li className="flex flex-col gap-2 rounded-sm border border-line bg-ink-900 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 space-y-1">
        <p className="truncate text-sm font-medium text-cream">{document.fileName}</p>
        <p className="text-xs text-muted">
          v{document.version} · {formatFileSize(document.sizeBytes)} ·{' '}
          {new Intl.DateTimeFormat('en-GB', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
            timeZone: 'UTC',
          }).format(document.createdAt)}{' '}
          UTC
          {showApplication && document.applicationTitle ? ` · ${document.applicationTitle}` : ''}
        </p>
        {document.description ? (
          <p className="text-xs text-muted-strong">{document.description}</p>
        ) : null}
      </div>
      <a
        href={`/api/documents/${document.id}/download`}
        className="shrink-0 text-xs text-gold-300 hover:text-gold-200"
      >
        Download
      </a>
    </li>
  );
}
