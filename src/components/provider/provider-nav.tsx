import Link from 'next/link';
import { canOrganisation, type Permission } from '@/modules/identity/permissions';
import type { OrganisationMemberRole } from '@/server/db/schema/enums';

type NavItem = { href: string; label: string; permission: Permission };

const ITEMS: NavItem[] = [
  { href: '', label: 'Overview', permission: 'provider.read' },
  { href: 'programmes', label: 'Programmes', permission: 'provider.read' },
  { href: 'applications', label: 'Applications', permission: 'provider.applications.read' },
  { href: 'analytics', label: 'Reporting', permission: 'provider.read' },
  { href: 'verification', label: 'Verification', permission: 'provider.read' },
  { href: 'settings', label: 'Settings', permission: 'provider.read' },
];

/** Section navigation, filtered by the member's permissions. */
export function ProviderNav({
  slug,
  role,
  current,
}: {
  slug: string;
  role: OrganisationMemberRole;
  current: string;
}) {
  const items = ITEMS.filter((item) => canOrganisation(role, item.permission));

  return (
    <nav aria-label="Provider sections" className="flex flex-wrap gap-2 text-sm">
      {items.map((item) => {
        const active = item.href === current;
        const href = item.href ? `/provider/${slug}/${item.href}` : `/provider/${slug}`;
        return (
          <Link
            key={item.href || 'overview'}
            href={href}
            aria-current={active ? 'page' : undefined}
            className={`rounded-sm border px-3 py-1.5 ${
              active
                ? 'border-gold-500 text-gold-300'
                : 'border-line text-muted hover:border-gold-500'
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

const VERIFICATION_LABELS: Record<string, string> = {
  unverified: 'Not verified',
  pending_review: 'Awaiting platform review',
  verified: 'Verified',
  rejected: 'Rejected',
  suspended: 'Suspended',
  expired: 'Verification expired',
};

export function verificationLabel(status: string): string {
  return VERIFICATION_LABELS[status] ?? status.replace(/_/g, ' ');
}

export function VerificationBadge({ status }: { status: string }) {
  const tone =
    status === 'verified'
      ? 'border-emerald-500/40 text-emerald-300'
      : status === 'pending_review'
        ? 'border-amber-500/40 text-amber-200'
        : status === 'rejected' || status === 'suspended'
          ? 'border-red-500/40 text-red-300'
          : 'border-line text-muted';

  return (
    <span className={`inline-flex rounded-sm border px-2 py-0.5 text-xs ${tone}`}>
      {verificationLabel(status)}
    </span>
  );
}

export const PROGRAMME_STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  in_review: 'In platform review',
  published: 'Published',
  rejected: 'Returned for changes',
  withdrawn: 'Withdrawn',
  expired: 'Expired',
  archived: 'Archived',
};

export function programmeStatusLabel(status: string): string {
  return PROGRAMME_STATUS_LABELS[status] ?? status.replace(/_/g, ' ');
}
