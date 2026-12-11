import Link from 'next/link';
import type { Permission } from '@/modules/identity/permissions';
import { canOrganisation } from '@/modules/identity/permissions';
import type { OrganisationMemberRole } from '@/server/db/schema/enums';

type NavItem = { href: string; label: string; permission: Permission };

const ITEMS: NavItem[] = [
  { href: 'dashboard', label: 'Overview', permission: 'org.read' },
  { href: 'applications', label: 'Applications', permission: 'org.applications.read' },
  { href: 'reviews', label: 'Reviews', permission: 'org.reviews.read' },
  { href: 'activity', label: 'Activity', permission: 'org.audit.read' },
  // The organisation's own security record. Filtered by permission like every
  // other item, so a role without `org.security.read` never sees the link.
  { href: 'security', label: 'Security', permission: 'org.security.read' },
  { href: 'settings', label: 'Settings', permission: 'org.update' },
];

/** Section navigation, filtered by the role's permissions rather than hidden in CSS. */
export function OrganisationNav({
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
    <nav aria-label="Organisation sections" className="flex flex-wrap gap-2 text-sm">
      {items.map((item) => {
        const active = item.href === current;
        return (
          <Link
            key={item.href}
            href={`/organisations/${slug}/${item.href}`}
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
