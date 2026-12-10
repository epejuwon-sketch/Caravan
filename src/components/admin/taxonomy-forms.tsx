'use client';

import { useActionState } from 'react';
import {
  createCategoryAction,
  updateCategoryAction,
  updateFundingTypeAction,
} from '@/app/actions/opportunity-actions';
import { Field, HiddenInput, SelectField, TextareaField } from '@/components/ui/field';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';
import type { FundingType } from '@/server/db/schema/enums';

const IDLE: ActionResult = { status: 'idle' };

export type CategoryOption = { id: string; name: string };

export function CreateCategoryForm({
  csrfToken,
  categories,
}: {
  csrfToken: string;
  categories: CategoryOption[];
}) {
  const [state, action] = useActionState(createCategoryAction, IDLE);

  return (
    <form action={action} className="space-y-4">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <FormStatus state={state} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" name="name" required maxLength={120} errors={state.fieldErrors?.name} />
        <Field
          label="Slug"
          name="slug"
          required
          maxLength={80}
          hint="Lowercase words separated by hyphens."
          errors={state.fieldErrors?.slug}
        />
        <SelectField
          label="Parent category"
          name="parentId"
          options={[
            { value: '', label: 'Top-level category' },
            ...categories.map((category) => ({ value: category.id, label: category.name })),
          ]}
          errors={state.fieldErrors?.parentId}
        />
        <Field
          label="Sort order"
          name="sortOrder"
          defaultValue="0"
          errors={state.fieldErrors?.sortOrder}
        />
      </div>
      <TextareaField
        label="Description"
        name="description"
        rows={2}
        maxLength={1_000}
        errors={state.fieldErrors?.description}
      />
      <label className="flex items-center gap-2 text-sm text-cream">
        <input
          type="checkbox"
          name="isActive"
          defaultChecked
          className="h-4 w-4 rounded-sm border border-line bg-ink-900 accent-gold-500"
        />
        Active
      </label>
      <SubmitButton pendingLabel="Creating…">Create category</SubmitButton>
    </form>
  );
}

export function CategoryEditForm({
  csrfToken,
  category,
  categories,
}: {
  csrfToken: string;
  category: {
    id: string;
    slug: string;
    name: string;
    description: string | null;
    parentId: string | null;
    sortOrder: number;
    isActive: boolean;
  };
  categories: CategoryOption[];
}) {
  const [state, action] = useActionState(updateCategoryAction, IDLE);

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="categoryId" value={category.id} />
      <FormStatus state={state} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field
          label="Name"
          name="name"
          defaultValue={category.name}
          required
          maxLength={120}
          errors={state.fieldErrors?.name}
        />
        <Field
          label="Slug"
          name="slug"
          defaultValue={category.slug}
          required
          maxLength={80}
          errors={state.fieldErrors?.slug}
        />
        <SelectField
          label="Parent"
          name="parentId"
          options={[
            { value: '', label: 'Top-level category' },
            ...categories
              .filter((option) => option.id !== category.id)
              .map((option) => ({ value: option.id, label: option.name })),
          ]}
          defaultValue={category.parentId ?? ''}
          errors={state.fieldErrors?.parentId}
        />
        <Field
          label="Sort order"
          name="sortOrder"
          defaultValue={category.sortOrder.toString()}
          errors={state.fieldErrors?.sortOrder}
        />
      </div>
      <TextareaField
        label="Description"
        name="description"
        rows={2}
        maxLength={1_000}
        defaultValue={category.description ?? ''}
        errors={state.fieldErrors?.description}
      />
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-sm text-cream">
          <input
            type="checkbox"
            name="isActive"
            defaultChecked={category.isActive}
            className="h-4 w-4 rounded-sm border border-line bg-ink-900 accent-gold-500"
          />
          Active
        </label>
        <SubmitButton variant="secondary" pendingLabel="Saving…" className="!px-3 !py-1.5 !text-xs">
          Save
        </SubmitButton>
      </div>
    </form>
  );
}

export function FundingTypeEditForm({
  csrfToken,
  definition,
}: {
  csrfToken: string;
  definition: {
    code: FundingType;
    label: string;
    description: string | null;
    sortOrder: number;
    isActive: boolean;
  };
}) {
  const [state, action] = useActionState(updateFundingTypeAction, IDLE);

  return (
    <form action={action} className="space-y-3">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="code" value={definition.code} />
      <FormStatus state={state} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field
          label="Label"
          name="label"
          defaultValue={definition.label}
          required
          maxLength={120}
          errors={state.fieldErrors?.label}
        />
        <Field
          label="Sort order"
          name="sortOrder"
          defaultValue={definition.sortOrder.toString()}
          errors={state.fieldErrors?.sortOrder}
        />
        <label className="flex items-end gap-2 pb-2 text-sm text-cream">
          <input
            type="checkbox"
            name="isActive"
            defaultChecked={definition.isActive}
            className="h-4 w-4 rounded-sm border border-line bg-ink-900 accent-gold-500"
          />
          Active
        </label>
      </div>
      <TextareaField
        label="Description"
        name="description"
        rows={2}
        maxLength={1_000}
        defaultValue={definition.description ?? ''}
        errors={state.fieldErrors?.description}
      />
      <SubmitButton variant="secondary" pendingLabel="Saving…" className="!px-3 !py-1.5 !text-xs">
        Save
      </SubmitButton>
    </form>
  );
}
