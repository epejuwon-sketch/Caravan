import { AnswerBlocks } from './answer-blocks';
import type { ConversationMessage } from '@/modules/auriela/conversations';
import { formatTimestamp } from '@/lib/datetime';

export function MessageThread({ messages }: { messages: ConversationMessage[] }) {
  if (messages.length === 0) {
    return (
      <p className="text-sm text-muted">
        No messages yet. Ask a question to start, and AURIELA will answer from CARAVAN&apos;s
        verified records.
      </p>
    );
  }

  const last = messages[messages.length - 1];

  return (
    <ol className="space-y-6" aria-label="Conversation">
      {messages.map((message) => (
        <li key={message.id}>
          {message.role === 'user' ? (
            <div className="rounded-sm border border-line bg-ink-900 px-4 py-3">
              <div className="mb-1 flex items-center gap-2">
                <span className="text-xs font-semibold tracking-wide text-gold-300 uppercase">
                  You
                </span>
                <span className="text-xs text-muted">{formatTimestamp(message.createdAt)}</span>
              </div>
              <p className="text-sm leading-relaxed whitespace-pre-line text-cream">
                {message.content}
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {message.answer ? (
                <AnswerBlocks answer={message.answer} />
              ) : (
                <p className="text-sm text-muted">This answer could not be displayed.</p>
              )}
              <p className="text-xs text-muted">
                {message.provider ? `${message.provider}` : 'AURIELA'}
                {message.model ? ` · ${message.model}` : ''}
                {message.latencyMs ? ` · ${(message.latencyMs / 1000).toFixed(1)}s` : ''}
                {message.usage?.totalTokens ? ` · ${message.usage.totalTokens} tokens` : ''}
              </p>
            </div>
          )}
        </li>
      ))}

      {last?.role === 'user' ? (
        <li>
          <p
            role="status"
            className="rounded-sm border border-amber-700/40 bg-amber-500/5 px-4 py-3 text-sm text-amber-200"
          >
            AURIELA did not store an answer for this question. Send it again, or check the provider
            status above.
          </p>
        </li>
      ) : null}
    </ol>
  );
}
