'use client';

import { useActionState } from 'react';
import { createSourceAction, updateSourceAction } from '@/app/actions/source-actions';
import {
  CheckboxField,
  Field,
  FormSection,
  HiddenInput,
  SelectField,
  TextareaField,
} from '@/components/ui/field';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';
import type { SourceDetail } from '@/modules/sources/service';
import { SOURCE_ACCESS_METHOD_LABELS, SOURCE_KIND_LABELS } from '@/modules/sources/labels';

const IDLE: ActionResult = { status: 'idle' };

export function SourceForm({
  csrfToken,
  source,
  providers,
  countries,
  defaultCountryCode,
}: {
  csrfToken: string;
  source?: SourceDetail;
  providers: { id: string; name: string }[];
  countries: { code: string; name: string }[];
  defaultCountryCode?: string;
}) {
  const [state, formAction] = useActionState(
    source ? updateSourceAction : createSourceAction,
    IDLE,
  );

  const errors = state.status === 'error' ? state.fieldErrors : undefined;

  return (
    <form action={formAction} className="space-y-8">
      <HiddenInput name="csrfToken" value={csrfToken} />
      {source ? <HiddenInput name="sourceId" value={source.id} /> : null}
      <FormStatus state={state} />

      <FormSection
        title="What the source is"
        description="A source is the provenance record behind every opportunity. Record only what the provider publishes."
      >
        <Field
          label="Source name"
          name="name"
          required
          defaultValue={source?.name}
          errors={errors?.name}
          maxLength={160}
        />
        <SelectField
          label="Source type"
          name="kind"
          defaultValue={source?.kind ?? 'official_website'}
          options={Object.entries(SOURCE_KIND_LABELS).map(([value, label]) => ({ value, label }))}
          errors={errors?.kind}
        />
        <Field
          label="Source URL"
          name="url"
          type="url"
          required
          defaultValue={source?.url}
          errors={errors?.url}
          hint="The exact page or feed the information comes from."
        />
        <SelectField
          label="Funding provider"
          name="providerId"
          defaultValue={source?.providerId ?? ''}
          options={[
            { value: '', label: 'Not linked' },
            ...providers.map((provider) => ({ value: provider.id, label: provider.name })),
          ]}
          errors={errors?.providerId}
          hint="Link a provider when the source belongs to a known funder."
        />
        <SelectField
          label="Country"
          name="countryCode"
          defaultValue={source?.countryCode ?? defaultCountryCode ?? ''}
          options={[
            { value: '', label: 'Not stated' },
            ...countries.map((country) => ({ value: country.code, label: country.name })),
          ]}
          errors={errors?.countryCode}
        />
        <TextareaField
          label="What this source covers"
          name="description"
          rows={3}
          maxLength={2_000}
          defaultValue={source?.description ?? ''}
          errors={errors?.description}
          hint="Plain description of the page, feed or portal."
        />
      </FormSection>

      <FormSection
        title="How CARAVAN may read it"
        description="Manual sources are entered by staff. Automated methods are read by the ingestion service under a strict retrieval policy."
      >
        <SelectField
          label="Access method"
          name="accessMethod"
          defaultValue={source?.accessMethod ?? 'manual'}
          options={Object.entries(SOURCE_ACCESS_METHOD_LABELS).map(([value, label]) => ({
            value,
            label,
          }))}
          errors={errors?.accessMethod}
          hint="JSON and RSS feeds carry named fields; HTML pages yield links only."
        />
        <Field
          label="Minimum minutes between runs"
          name="minIntervalMinutes"
          type="number"
          defaultValue={String(source?.minIntervalMinutes ?? 60)}
          errors={errors?.minIntervalMinutes}
          hint="Between 5 and 10080. Runs closer together are refused unless a reviewer overrides it."
        />
        <CheckboxField
          label="Active"
          name="isActive"
          defaultChecked={source?.isActive ?? true}
          hint="Inactive sources are never retrieved."
        />
        <CheckboxField
          label="Designate as an official provider channel"
          name="isOfficial"
          defaultChecked={source?.isOfficial ?? false}
          hint="Only possible once the source has been verified. This is a staff statement, not an automatic label."
        />
      </FormSection>

      <div className="flex flex-wrap items-center gap-4">
        <SubmitButton>{source ? 'Save source' : 'Create source'}</SubmitButton>
        <p className="text-xs text-muted">
          Nothing is published by adding a source. Discovered records wait in the review queue.
        </p>
      </div>
    </form>
  );
}
