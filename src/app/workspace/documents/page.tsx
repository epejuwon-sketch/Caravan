import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { EmptyState } from '@/components/empty-state';
import { ButtonLink } from '@/components/ui/button-link';
import { DocumentActions, UploadDocumentForm } from '@/components/workspace/forms';
import { DocumentRow } from '@/components/workspace/panels';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { AuthorisationError } from '@/modules/identity/permissions';
import { listApplications } from '@/modules/workspace/applications';
import { listDocuments } from '@/modules/workspace/documents';
import { DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_LABELS } from '@/modules/workspace/labels';
import { describeStorage } from '@/server/storage/files';
import { getDb } from '@/server/db/client';
import { organisations as organisationsTable } from '@/server/db/schema';
import { asc, inArray } from 'drizzle-orm';
import type { DocumentCategory } from '@/server/db/schema/enums';

export const metadata: Metadata = { title: 'Document library' };
export const dynamic = 'force-dynamic';

export default async function DocumentLibraryPage({
  searchParams,
}: {
  searchParams: Promise<{ scope?: string; category?: string }>;
}) {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return (
      <div className="container-page py-12">
        <p className="text-sm text-muted">
          The document library is unavailable because this environment has no database configured.
        </p>
      </div>
    );
  }
  if (viewer.status === 'anonymous') {
    redirect('/sign-in?next=/workspace/documents');
  }

  const params = await searchParams;
  const db = getDb();
  const csrfToken = await getCsrfToken();

  const organisationIds = viewer.context.actor.memberships
    .filter((membership) => membership.status === 'active')
    .map((membership) => membership.organisationId);

  const organisations =
    organisationIds.length > 0
      ? await db
          .select({ id: organisationsTable.id, name: organisationsTable.name })
          .from(organisationsTable)
          .where(inArray(organisationsTable.id, organisationIds))
          .orderBy(asc(organisationsTable.name))
      : [];

  const activeScope =
    organisations.find((organisation) => organisation.id === params.scope) ?? null;
  const category = (DOCUMENT_CATEGORIES as readonly string[]).includes(params.category ?? '')
    ? (params.category as DocumentCategory)
    : null;

  let documents;
  let applications;
  try {
    [documents, applications] = await Promise.all([
      listDocuments(db, {
        actor: viewer.context.actor,
        organisationId: activeScope?.id ?? null,
        category,
      }),
      listApplications(db, {
        actor: viewer.context.actor,
        organisationId: activeScope?.id ?? null,
      }),
    ]);
  } catch (error) {
    if (!(error instanceof AuthorisationError)) throw error;
    return (
      <div className="container-page py-12">
        <EmptyState
          title="You cannot view this library"
          description="Your role in that organisation does not include reading its documents."
          action={<ButtonLink href="/workspace/documents">Back to my library</ButtonLink>}
        />
      </div>
    );
  }

  const storage = describeStorage();
  const activeApplications = applications.filter(
    (application) => application.status !== 'archived',
  );
  const applicationOptions = activeApplications.map((application) => ({
    value: application.id,
    label: application.title,
  }));

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-2">
        <p className="eyebrow">Document library</p>
        <h1 className="font-display text-3xl text-cream">
          {activeScope ? `${activeScope.name} documents` : 'Your documents'}
        </h1>
        <p className="max-w-2xl text-sm text-muted">
          Files you upload are stored privately and served only through an authorised download.
          Metadata is kept in the database; the file itself is stored on this instance&rsquo;s disk
          ({storage.kind.replace('_', ' ')}), not in a shared object store.
        </p>
      </header>

      {organisations.length > 0 ? (
        <nav aria-label="Library scope" className="flex flex-wrap items-center gap-2 text-sm">
          <Link
            href="/workspace/documents"
            className={`rounded-sm border px-3 py-1.5 ${activeScope ? 'border-line text-muted hover:border-gold-500' : 'border-gold-500 text-gold-300'}`}
          >
            Personal
          </Link>
          {organisations.map((organisation) => (
            <Link
              key={organisation.id}
              href={`/workspace/documents?scope=${organisation.id}`}
              className={`rounded-sm border px-3 py-1.5 ${activeScope?.id === organisation.id ? 'border-gold-500 text-gold-300' : 'border-line text-muted hover:border-gold-500'}`}
            >
              {organisation.name}
            </Link>
          ))}
        </nav>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted">Category:</span>
        <Link
          href={
            activeScope ? `/workspace/documents?scope=${activeScope.id}` : '/workspace/documents'
          }
          className={`rounded-sm border px-2.5 py-1 ${category ? 'border-line text-muted hover:border-gold-500' : 'border-gold-500 text-gold-300'}`}
        >
          All
        </Link>
        {DOCUMENT_CATEGORIES.map((value) => (
          <Link
            key={value}
            href={`/workspace/documents?category=${value}${activeScope ? `&scope=${activeScope.id}` : ''}`}
            className={`rounded-sm border px-2.5 py-1 ${category === value ? 'border-gold-500 text-gold-300' : 'border-line text-muted hover:border-gold-500'}`}
          >
            {DOCUMENT_CATEGORY_LABELS[value]}
          </Link>
        ))}
      </div>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <section aria-labelledby="library-heading" className="space-y-4">
          <h2 id="library-heading" className="font-display text-xl text-cream">
            {documents.length} document{documents.length === 1 ? '' : 's'}
          </h2>

          {documents.length === 0 ? (
            <EmptyState
              title="No documents here yet"
              description="Upload a registration certificate, audited accounts or a proposal. Files are validated by type and size, then stored privately."
            />
          ) : (
            <ul className="space-y-3">
              {documents.map((document) => (
                <li key={document.id} className="space-y-3">
                  <ul>
                    <DocumentRow document={document} showApplication />
                  </ul>
                  <details className="rounded-sm border border-line bg-ink-900/60 p-4">
                    <summary className="cursor-pointer text-xs text-gold-300">
                      Manage {document.fileName}
                    </summary>
                    <div className="pt-4">
                      <DocumentActions
                        csrfToken={csrfToken}
                        documentId={document.id}
                        category={document.category}
                        description={document.description}
                        applications={applicationOptions}
                      />
                      <div className="mt-4 border-t border-line pt-4">
                        <p className="mb-2 text-xs font-semibold tracking-wide text-muted-strong">
                          Replace with a new version
                        </p>
                        <UploadDocumentForm
                          csrfToken={csrfToken}
                          supersedesId={document.id}
                          applicationId={document.applicationId ?? undefined}
                          submitLabel={`Upload version ${document.version + 1}`}
                        />
                      </div>
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </section>

        <aside className="space-y-6">
          <section className="space-y-4 rounded-sm border border-line bg-ink-900/60 p-5">
            <h2 className="font-display text-lg text-cream">Upload a document</h2>
            <UploadDocumentForm csrfToken={csrfToken} />
          </section>

          <section className="space-y-2 rounded-sm border border-line bg-ink-900/60 p-5">
            <h2 className="font-display text-lg text-cream">How documents are handled</h2>
            <ul className="list-disc space-y-1 pl-5 text-xs text-muted">
              <li>The type is checked from the file&rsquo;s bytes, not its name.</li>
              <li>Storage keys are generated by the server; the original name is only a label.</li>
              <li>Downloads require a signed-in owner or an authorised organisation member.</li>
              <li>No malware scanner is configured, so uploads are stored unscanned.</li>
              <li>Deleting a document removes its file and keeps an audit entry.</li>
            </ul>
          </section>

          <ButtonLink href="/workspace" variant="secondary">
            Back to workspace
          </ButtonLink>
        </aside>
      </div>
    </div>
  );
}
