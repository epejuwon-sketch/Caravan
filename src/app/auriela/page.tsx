import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AurielaComposer } from '@/components/auriela/auriela-composer';
import { ConversationList } from '@/components/auriela/conversation-list';
import { ProviderStatus } from '@/components/auriela/provider-status';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { listConversations } from '@/modules/auriela/conversations';
import { AURIELA_RULES, getAurielaAvailability } from '@/modules/auriela/contract';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = {
  title: 'AURIELA — funding intelligence',
  description:
    'Ask AURIELA about funding opportunities in the CARAVAN catalogue. Answers cite verified records and separate facts from suggestions.',
};

export const dynamic = 'force-dynamic';

const SUGGESTIONS = [
  'Which grants are open to NGOs in Nigeria?',
  'What do I need to apply for an SME loan?',
  'Show research funding for universities.',
];

export default async function AurielaPage({
  searchParams,
}: {
  searchParams: Promise<{ deleted?: string }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="AURIELA" />;
  }
  if (viewer.status === 'anonymous') {
    redirect('/sign-in?next=/auriela');
  }

  const params = await searchParams;
  const db = getDb();
  const [conversations, csrfToken] = await Promise.all([
    listConversations(db, viewer.context.actor),
    getCsrfToken(),
  ]);
  const availability = getAurielaAvailability();

  return (
    <div className="container-page py-10">
      <div className="grid gap-8 lg:grid-cols-[18rem_1fr]">
        <aside className="space-y-6">
          <ConversationList conversations={conversations} />
          <div className="rounded-sm border border-line bg-ink-900 p-4">
            <h2 className="mb-2 eyebrow">Rules AURIELA follows</h2>
            <ul className="space-y-2 text-xs text-muted-strong">
              {AURIELA_RULES.map((rule) => (
                <li key={rule} className="flex gap-2">
                  <span
                    aria-hidden="true"
                    className="mt-1.5 size-1.5 shrink-0 rotate-45 bg-gold-500"
                  />
                  <span>{rule}</span>
                </li>
              ))}
            </ul>
          </div>
        </aside>

        <div className="space-y-6">
          <header className="space-y-2">
            <p className="eyebrow">Funding intelligence</p>
            <h1 className="font-display text-3xl text-cream sm:text-4xl">AURIELA</h1>
            <p className="max-w-2xl text-sm leading-relaxed text-muted">
              Ask about grants, loans, scholarships, fellowships, prizes and other funding in the
              CARAVAN catalogue. Every factual statement is tied to a verified record you can open,
              and anything the record does not state is listed separately.
            </p>
          </header>

          {params.deleted ? (
            <p
              role="status"
              className="rounded-sm border border-line bg-ink-900 px-4 py-3 text-sm text-muted-strong"
            >
              Conversation deleted. Its messages were removed with it.
            </p>
          ) : null}

          <ProviderStatus availability={availability} />

          <section className="rounded-sm border border-line bg-ink-900/60 p-5">
            <h2 className="mb-4 font-display text-xl text-cream">Start a conversation</h2>
            <AurielaComposer
              csrfToken={csrfToken}
              disabled={!availability.available}
              disabledReason="The question box is disabled because AURIELA has no working provider in this environment."
              suggestions={SUGGESTIONS}
            />
          </section>

          <p className="text-xs text-muted">
            Looking for the catalogue instead?{' '}
            <Link href="/opportunities" className="text-gold-300 hover:text-gold-200">
              Browse verified opportunities
            </Link>
            .
          </p>
        </div>
      </div>
    </div>
  );
}
