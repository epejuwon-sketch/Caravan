import Link from 'next/link';
import { SignOutButton } from '@/components/auth/sign-out-button';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { canPlatform } from '@/modules/identity/permissions';
import { unreadNotificationCount } from '@/modules/notifications/in-app';
import { getDb } from '@/server/db/client';

const PUBLIC_LINKS = [
  { href: '/opportunities', label: 'Opportunities' },
  { href: '/#verification', label: 'Verification' },
  { href: '/#auriela', label: 'AURIELA' },
  { href: '/#organisations', label: 'For organisations' },
  { href: '/pricing', label: 'Pricing' },
];

const SIGNED_IN_LINKS = [
  { href: '/opportunities', label: 'Opportunities' },
  { href: '/pricing', label: 'Pricing' },
  { href: '/workspace', label: 'Workspace' },
  { href: '/analytics', label: 'Insights' },
  { href: '/matches', label: 'Matches' },
  { href: '/auriela', label: 'AURIELA' },
  { href: '/organisations', label: 'Organisations' },
  { href: '/provider', label: 'Provider portal' },
  { href: '/institutions', label: 'Institutions' },
  { href: '/partners', label: 'Partners' },
  { href: '/billing', label: 'Billing' },
  { href: '/account', label: 'Account' },
];

export async function SiteHeader() {
  const viewer = await loadViewer();
  const csrfToken = viewer.status === 'authenticated' ? await getCsrfToken() : null;

  const staffLinks =
    viewer.status === 'authenticated' &&
    canPlatform(viewer.context.user.platformRole, 'platform.review.queue')
      ? [
          { href: '/admin/opportunities', label: 'Review queue' },
          { href: '/admin/ingestion', label: 'Ingestion' },
          { href: '/admin/sources', label: 'Sources' },
          { href: '/admin/providers', label: 'Providers' },
          { href: '/admin/analytics', label: 'Analytics' },
          { href: '/admin/data-quality', label: 'Data quality' },
          { href: '/admin/billing', label: 'Billing' },
        ]
      : [];

  // The sales inbox exposes members of the public's contact details, so the
  // link follows its own permission rather than the review-queue role.
  const salesLinks =
    viewer.status === 'authenticated' &&
    canPlatform(viewer.context.user.platformRole, 'platform.sales.manage')
      ? [{ href: '/admin/billing/enquiries', label: 'Sales inbox' }]
      : [];

  // Security intelligence reads other people's records, so the link follows the
  // permission rather than the review-queue role.
  const securityLinks =
    viewer.status === 'authenticated' &&
    canPlatform(viewer.context.user.platformRole, 'platform.security.read')
      ? [{ href: '/admin/security', label: 'Security' }]
      : [];

  // Integration control is a platform-owner decision, not a review-queue task.
  const integrationLinks =
    viewer.status === 'authenticated' &&
    canPlatform(viewer.context.user.platformRole, 'platform.integrations.manage')
      ? [{ href: '/admin/integrations', label: 'Integrations' }]
      : [];

  const oversightLinks =
    viewer.status === 'authenticated' &&
    canPlatform(viewer.context.user.platformRole, 'platform.organisations.read')
      ? [
          { href: '/admin/organisations', label: 'Organisations' },
          { href: '/admin/reviews', label: 'Review monitoring' },
        ]
      : [];

  let unread = 0;
  if (viewer.status === 'authenticated') {
    try {
      unread = await unreadNotificationCount(getDb(), viewer.context.actor);
    } catch {
      // A header must not fail the page when the database is briefly unavailable.
      unread = 0;
    }
  }

  const accountLinks =
    viewer.status === 'authenticated'
      ? [
          {
            href: '/notifications',
            label: unread > 0 ? `Notifications (${unread})` : 'Notifications',
          },
        ]
      : [];

  const links =
    viewer.status === 'authenticated'
      ? [
          ...SIGNED_IN_LINKS,
          ...accountLinks,
          ...staffLinks,
          ...salesLinks,
          ...securityLinks,
          ...oversightLinks,
          ...integrationLinks,
        ]
      : PUBLIC_LINKS;

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-ink-950/95 backdrop-blur">
      <div className="container-page flex flex-col gap-3 py-4 md:flex-row md:items-center md:justify-between md:gap-6">
        <div className="flex items-center justify-between gap-4">
          <Link href="/" className="group flex items-center gap-3" aria-label="CARAVAN home">
            <span aria-hidden="true" className="size-2 rotate-45 bg-gold-500" />
            <span className="text-base font-semibold tracking-[0.28em] text-cream">CARAVAN</span>
          </Link>
          <Link
            href={viewer.status === 'authenticated' ? '/account' : '/sign-in'}
            className="rounded-sm border border-gold-600 px-3 py-1.5 text-xs font-semibold tracking-wide text-gold-300 transition-colors hover:border-gold-400 hover:text-gold-200 md:hidden"
          >
            {viewer.status === 'authenticated' ? 'Account' : 'Sign in'}
          </Link>
        </div>
        <nav aria-label="Primary" className="-mx-3 md:mx-0">
          <ul className="flex flex-wrap items-center gap-x-1 gap-y-0.5 text-sm md:flex-nowrap">
            {links.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  className="rounded-sm px-3 py-2 text-muted-strong transition-colors hover:text-gold-300"
                >
                  {link.label}
                </Link>
              </li>
            ))}
            <li className="px-3 py-2">
              {viewer.status === 'authenticated' && csrfToken ? (
                <SignOutButton csrfToken={csrfToken} />
              ) : (
                // The compact CTA above already covers small screens.
                <Link
                  href="/sign-in"
                  className="hidden text-sm font-semibold text-gold-300 hover:text-gold-200 md:inline"
                >
                  Sign in
                </Link>
              )}
            </li>
          </ul>
        </nav>
      </div>
    </header>
  );
}
