import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ConfigurationNotice } from '@/components/auth/auth-shell';
import {
  CreateCategoryForm,
  CategoryEditForm,
  FundingTypeEditForm,
} from '@/components/admin/taxonomy-forms';
import { Badge } from '@/components/ui/badge';
import { FormSection } from '@/components/ui/field';
import { getCsrfToken, loadViewer } from '@/modules/identity/current-user';
import { canPlatform } from '@/modules/identity/permissions';
import { listCategories, listFundingTypes } from '@/modules/taxonomy/service';
import { getDb } from '@/server/db/client';

export const metadata: Metadata = { title: 'Taxonomy' };
export const dynamic = 'force-dynamic';

export default async function TaxonomyPage() {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return <ConfigurationNotice feature="Taxonomy management" />;
  }
  if (viewer.status === 'anonymous') {
    redirect('/sign-in?next=/admin/taxonomy');
  }

  const { context } = viewer;
  if (!canPlatform(context.user.platformRole, 'platform.taxonomy.manage')) {
    return (
      <div className="container-page max-w-xl space-y-4 py-16">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-2xl text-cream">You do not have access</h1>
        <p className="text-sm text-muted">
          Taxonomy management is limited to platform administrators and owners.
        </p>
        <Link
          href="/admin/opportunities"
          className="text-sm text-gold-300 underline-offset-4 hover:underline"
        >
          Back to the queue
        </Link>
      </div>
    );
  }

  const db = getDb();
  const csrfToken = await getCsrfToken();
  const categories = await listCategories(db);
  const fundingTypes = await listFundingTypes(db);

  return (
    <div className="container-page space-y-8 py-12">
      <header className="space-y-2">
        <p className="eyebrow">Platform administration</p>
        <h1 className="font-display text-3xl text-cream">Taxonomy</h1>
        <p className="max-w-2xl text-sm text-muted">
          Categories form a tree and funding types carry the labels applicants read. Deactivating a
          value hides it from new records without changing existing ones.
        </p>
      </header>

      <FormSection
        title="Funding types"
        description="The vocabulary is fixed in the database enum; labels, descriptions and availability are managed here."
      >
        <ul className="divide-y divide-line">
          {fundingTypes.map((definition) => (
            <li key={definition.code} className="space-y-3 py-4">
              <div className="flex flex-wrap items-center gap-2">
                <code className="rounded-sm border border-line px-2 py-0.5 text-xs text-muted-strong">
                  {definition.code}
                </code>
                <Badge variant={definition.isActive ? 'positive' : 'muted'}>
                  {definition.isActive ? 'Active' : 'Inactive'}
                </Badge>
                <span className="text-xs text-muted">
                  {definition.opportunityCount} opportunity record(s)
                </span>
              </div>
              <FundingTypeEditForm
                csrfToken={csrfToken}
                definition={{
                  code: definition.code,
                  label: definition.label,
                  description: definition.description,
                  sortOrder: definition.sortOrder,
                  isActive: definition.isActive,
                }}
              />
            </li>
          ))}
        </ul>
      </FormSection>

      <FormSection
        title="New category"
        description="Slugs are permanent public identifiers, so choose them carefully."
      >
        <CreateCategoryForm
          csrfToken={csrfToken}
          categories={categories.map((category) => ({ id: category.id, name: category.name }))}
        />
      </FormSection>

      <FormSection title="Categories" description={`${categories.length} category record(s).`}>
        <ul className="divide-y divide-line">
          {categories.map((category) => (
            <li key={category.id} className="space-y-3 py-4">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                <span className="text-sm text-cream">{category.name}</span>
                <Badge variant={category.isActive ? 'positive' : 'muted'}>
                  {category.isActive ? 'Active' : 'Inactive'}
                </Badge>
                {category.parentName ? <span>Parent: {category.parentName}</span> : null}
                <span>{category.opportunityCount} opportunity record(s)</span>
              </div>
              <CategoryEditForm
                csrfToken={csrfToken}
                category={{
                  id: category.id,
                  slug: category.slug,
                  name: category.name,
                  description: category.description,
                  parentId: category.parentId,
                  sortOrder: category.sortOrder,
                  isActive: category.isActive,
                }}
                categories={categories.map((option) => ({ id: option.id, name: option.name }))}
              />
            </li>
          ))}
        </ul>
      </FormSection>
    </div>
  );
}
