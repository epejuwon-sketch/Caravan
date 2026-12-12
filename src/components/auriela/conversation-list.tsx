import Link from 'next/link';
import type { ConversationSummary } from '@/modules/auriela/conversations';
import { formatTimestamp } from '@/lib/datetime';

export function ConversationList({
  conversations,
  activeId,
}: {
  conversations: ConversationSummary[];
  activeId?: string;
}) {
  return (
    <nav aria-label="Your conversations" className="space-y-2">
      <div className="flex items-center justify-between">
        <h2 className="eyebrow">Conversations</h2>
        <Link
          href="/auriela"
          className="rounded-sm border border-line px-2.5 py-1 text-xs text-muted-strong transition-colors hover:border-gold-600 hover:text-gold-200"
        >
          New
        </Link>
      </div>

      {conversations.length === 0 ? (
        <p className="rounded-sm border border-dashed border-line-strong px-3 py-4 text-xs text-muted">
          No conversations yet.
        </p>
      ) : (
        <ul className="space-y-1">
          {conversations.map((conversation) => {
            const active = conversation.id === activeId;
            return (
              <li key={conversation.id}>
                <Link
                  href={`/auriela/${conversation.id}`}
                  aria-current={active ? 'page' : undefined}
                  className={`block rounded-sm border px-3 py-2 transition-colors ${
                    active
                      ? 'border-gold-600 bg-gold-500/10 text-cream'
                      : 'border-transparent text-muted-strong hover:border-line hover:bg-ink-900'
                  }`}
                >
                  <span className="line-clamp-2 block text-sm">{conversation.title}</span>
                  <span className="mt-1 block text-xs text-muted">
                    {formatTimestamp(conversation.lastMessageAt)}
                    {conversation.organisationName ? ` · ${conversation.organisationName}` : ''}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </nav>
  );
}
