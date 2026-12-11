import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { AurielaComposer } from '@/components/auriela/auriela-composer';
import { ConversationList } from '@/components/auriela/conversation-list';
import { DeleteConversationForm } from '@/components/auriela/delete-conversation-form';
import { MessageThread } from '@/components/auriela/message-thread';
import { ProviderStatus } from '@/components/auriela/provider-status';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { listConversations, loadConversation } from '@/modules/auriela/conversations';
import { getAurielaAvailability } from '@/modules/auriela/contract';
import { getDb } from '@/server/db/client';
import { formatTimestamp } from '@/lib/datetime';

export const dynamic = 'force-dynamic';

type RouteParams = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: RouteParams): Promise<Metadata> {
  const { id } = await params;
  const viewer = await loadViewer();
  if (viewer.status !== 'authenticated') {
    return { title: 'AURIELA conversation', robots: { index: false, follow: false } };
  }

  const result = await loadConversation(getDb(), viewer.context.actor, id, { messageLimit: 1 });
  if (!result.ok) {
    return { title: 'Conversation not found', robots: { index: false, follow: false } };
  }

  return {
    title: result.conversation.title,
    robots: { index: false, follow: false },
  };
}

export default async function AurielaConversationPage({ params }: RouteParams) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="AURIELA" />;
  }
  if (viewer.status === 'anonymous') {
    const { id } = await params;
    redirect(`/sign-in?next=/auriela/${id}`);
  }

  const { id } = await params;
  const db = getDb();
  const [result, conversations, csrfToken] = await Promise.all([
    loadConversation(db, viewer.context.actor, id),
    listConversations(db, viewer.context.actor),
    getCsrfToken(),
  ]);

  // A conversation that is not yours is indistinguishable from one that does
  // not exist, so an identifier cannot be probed.
  if (!result.ok) notFound();

  const { conversation } = result;
  const availability = getAurielaAvailability();

  return (
    <div className="container-page py-10">
      <div className="grid gap-8 lg:grid-cols-[18rem_1fr]">
        <aside className="space-y-6">
          <ConversationList conversations={conversations} activeId={conversation.id} />
        </aside>

        <div className="space-y-6">
          <header className="space-y-2">
            <p className="eyebrow">
              <Link href="/auriela" className="hover:text-gold-200">
                AURIELA
              </Link>
            </p>
            <h1 className="font-display text-2xl text-cream sm:text-3xl">{conversation.title}</h1>
            <p className="text-xs text-muted">
              Started {formatTimestamp(conversation.createdAt)} · Last activity{' '}
              {formatTimestamp(conversation.lastMessageAt)}
              {conversation.organisationName ? ` · ${conversation.organisationName}` : ''}
            </p>
          </header>

          <ProviderStatus availability={availability} />

          <section
            aria-label="Conversation"
            className="rounded-sm border border-line bg-ink-950 p-5"
          >
            <MessageThread messages={conversation.messages} />
          </section>

          <section className="rounded-sm border border-line bg-ink-900/60 p-5">
            <h2 className="mb-4 font-display text-lg text-cream">Continue the conversation</h2>
            <AurielaComposer
              csrfToken={csrfToken}
              conversationId={conversation.id}
              organisationId={conversation.organisationId}
              disabled={!availability.available}
              disabledReason="The question box is disabled because AURIELA has no working provider in this environment."
            />
          </section>

          <section className="rounded-sm border border-line bg-ink-950 p-4">
            <h2 className="mb-2 eyebrow">Conversation data</h2>
            <p className="mb-3 text-xs text-muted">
              This conversation is visible only to you. Deleting it removes every message and its
              stored answer immediately; the deletion itself is recorded in the audit trail.
            </p>
            <DeleteConversationForm csrfToken={csrfToken} conversationId={conversation.id} />
          </section>
        </div>
      </div>
    </div>
  );
}
