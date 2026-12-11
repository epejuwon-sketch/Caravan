import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { EmptyState } from '@/components/empty-state';
import {
  MarkAllNotificationsReadForm,
  MarkNotificationReadForm,
} from '@/components/notifications/notification-forms';
import { FormSection } from '@/components/ui/field';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { listNotifications } from '@/modules/notifications/in-app';
import { resolveMemberOrganisationSlugs } from '@/modules/notifications/links';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Notifications' };
export const dynamic = 'force-dynamic';

export default async function NotificationsPage() {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Notifications" />;
  }
  if (viewer.status === 'anonymous') {
    redirect('/sign-in?next=/notifications');
  }

  const db = getDb();
  const csrfToken = await getCsrfToken();
  const notifications = await listNotifications(db, { actor: viewer.context.actor, limit: 100 });
  const unread = notifications.filter((notification) => notification.readAt === null).length;

  // Organisation security notifications link to the console, but only for an
  // organisation the reader still belongs to.
  const organisationSlugs = await resolveMemberOrganisationSlugs(db, {
    actor: viewer.context.actor,
    organisationIds: notifications
      .filter((row) => row.entityType === 'organisation_security' && row.entityId)
      .map((row) => row.entityId!),
  });

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-2">
        <p className="eyebrow">Your account</p>
        <h1 className="font-display text-3xl text-cream">Notifications</h1>
        <p className="max-w-2xl text-sm text-muted">
          In-app notifications about your reviews and applications. CARAVAN has no email, SMS or
          push provider configured, so nothing is delivered outside this page.
        </p>
      </header>

      {unread > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-line bg-ink-900/60 p-4">
          <p className="text-sm text-cream">
            {unread} unread notification{unread === 1 ? '' : 's'}.
          </p>
          <MarkAllNotificationsReadForm csrfToken={csrfToken} />
        </div>
      ) : null}

      {notifications.length === 0 ? (
        <EmptyState
          title="Nothing yet"
          description="Notifications appear when you are assigned a review, asked for information, or when a review you worked on is completed."
        />
      ) : (
        <FormSection title="Recent" description={`${notifications.length} notification(s).`}>
          <ul className="divide-y divide-line">
            {notifications.map((notification) => (
              <li
                key={notification.id}
                className="flex flex-col gap-2 py-4 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="min-w-0">
                  <p className={notification.readAt ? 'text-sm text-muted' : 'text-sm text-cream'}>
                    {notification.title}
                    {notification.readAt === null ? (
                      <span className="ml-2 text-[0.6875rem] tracking-wide text-gold-300 uppercase">
                        Unread
                      </span>
                    ) : null}
                  </p>
                  {notification.body ? (
                    <p className="mt-1 text-xs text-muted">{notification.body}</p>
                  ) : null}
                  <p className="mt-1 text-xs text-muted">
                    {notification.createdAt.toISOString().slice(0, 16).replace('T', ' ')} UTC
                    {notification.entityType === 'application' && notification.entityId ? (
                      <>
                        {' · '}
                        <Link
                          href={`/workspace/${notification.entityId}`}
                          className="text-gold-300 underline-offset-4 hover:underline"
                        >
                          Open the application
                        </Link>
                      </>
                    ) : null}
                    {notification.entityType === 'organisation_security' &&
                    notification.entityId &&
                    organisationSlugs.get(notification.entityId) ? (
                      <>
                        {' · '}
                        <Link
                          href={`/organisations/${organisationSlugs.get(notification.entityId)}/security`}
                          className="text-gold-300 underline-offset-4 hover:underline"
                        >
                          Open organisation security
                        </Link>
                      </>
                    ) : null}
                  </p>
                </div>
                {notification.readAt === null ? (
                  <MarkNotificationReadForm
                    csrfToken={csrfToken}
                    notificationId={notification.id}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        </FormSection>
      )}
    </div>
  );
}
