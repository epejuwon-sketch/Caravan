'use client';

import { useActionState } from 'react';
import {
  mergeCandidateAction,
  promoteCandidateAction,
  rejectCandidateAction,
} from '@/app/actions/ingestion-actions';
import { Field, FormSection, HiddenInput, SelectField, TextareaField } from '@/components/ui/field';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';
import { fundingTypeLabel } from '@/modules/opportunities/labels';
import type { CandidateDetail } from '@/modules/ingestion/review';
import { fundingType } from '@/server/db/schema/enums';

const IDLE: ActionResult = { status: 'idle' };

export function CandidateReviewForm({
  csrfToken,
  candidate,
  providers,
  categories,
  currencies,
  countries,
  defaultCountryCode,
}: {
  csrfToken: string;
  candidate: CandidateDetail;
  providers: { id: string; name: string }[];
  categories: { id: string; name: string; parentName: string | null }[];
  currencies: { code: string; name: string }[];
  countries: { code: string; name: string }[];
  defaultCountryCode?: string | null;
}) {
  const [promoteState, promoteAction] = useActionState(promoteCandidateAction, IDLE);
  const [rejectState, rejectAction] = useActionState(rejectCandidateAction, IDLE);
  const [mergeState, mergeAction] = useActionState(mergeCandidateAction, IDLE);

  const errors = promoteState.status === 'error' ? promoteState.fieldErrors : undefined;
  const isPending = candidate.status === 'pending_review';

  return (
    <div className="space-y-8">
      <FormSection
        title="What the source states"
        description="Extracted values are copied from the source and never improved on. Anything missing stays missing."
      >
        <dl className="grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-xs font-semibold tracking-wide text-muted-strong">Source URL</dt>
            <dd className="mt-1 text-sm break-all text-cream">
              <a
                href={candidate.sourceUrl}
                className="text-gold-300 underline-offset-4 hover:underline"
                rel="noreferrer noopener"
                target="_blank"
              >
                {candidate.sourceUrl}
              </a>
            </dd>
          </div>
          <div>
            <dt className="text-xs font-semibold tracking-wide text-muted-strong">
              Extraction confidence
            </dt>
            <dd className="mt-1 text-sm text-cream">{candidate.confidence}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold tracking-wide text-muted-strong">
              Amount as stated
            </dt>
            <dd className="mt-1 text-sm text-cream">{candidate.amountText ?? 'Not stated'}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold tracking-wide text-muted-strong">
              Deadline as stated
            </dt>
            <dd className="mt-1 text-sm text-cream">{candidate.deadlineText ?? 'Not stated'}</dd>
          </div>
        </dl>
        {candidate.missingFields.length > 0 ? (
          <p className="text-xs text-amber-200">
            Not present in the source: {candidate.missingFields.join(', ')}. Add them only from the
            provider&apos;s own page.
          </p>
        ) : null}
        <details className="rounded-sm border border-line bg-ink-900/60 p-4">
          <summary className="cursor-pointer text-xs font-semibold tracking-wide text-muted-strong">
            Raw extracted record
          </summary>
          <pre className="mt-3 max-h-72 overflow-auto text-xs break-all whitespace-pre-wrap text-muted">
            {JSON.stringify(candidate.extracted, null, 2)}
          </pre>
        </details>
      </FormSection>

      {candidate.matches.length > 0 ? (
        <FormSection
          title="Possible duplicates"
          description="These matches are suggestions, not decisions. Merging keeps the existing record's history and verification."
        >
          <ul className="space-y-3">
            {candidate.matches.map((match) => (
              <li
                key={match.opportunityId}
                className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-line bg-ink-900/60 p-3"
              >
                <div>
                  <p className="text-sm text-cream">
                    {candidate.matchTitles[match.opportunityId] ?? 'Existing opportunity'}
                  </p>
                  <p className="text-xs text-muted">{match.reason}</p>
                </div>
                {isPending ? (
                  <form action={mergeAction}>
                    <HiddenInput name="csrfToken" value={csrfToken} />
                    <HiddenInput name="candidateId" value={candidate.id} />
                    <HiddenInput name="opportunityId" value={match.opportunityId} />
                    <SubmitButton variant="secondary">Merge into this record</SubmitButton>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
          <FormStatus state={mergeState} />
        </FormSection>
      ) : null}

      {isPending ? (
        <>
          <FormSection
            title="Import as a draft"
            description="The draft follows the normal lifecycle: it must be submitted, verified and approved before it can be published."
          >
            <form action={promoteAction} className="space-y-4">
              <HiddenInput name="csrfToken" value={csrfToken} />
              <HiddenInput name="candidateId" value={candidate.id} />
              <FormStatus state={promoteState} />

              <Field
                label="Title"
                name="title"
                required
                defaultValue={candidate.title}
                errors={errors?.title}
                maxLength={200}
              />
              <SelectField
                label="Funding type"
                name="fundingType"
                defaultValue={candidate.fundingTypeGuess ?? 'grant'}
                options={fundingType.enumValues.map((value) => ({
                  value,
                  label: fundingTypeLabel(value),
                }))}
                errors={errors?.fundingType}
              />
              <SelectField
                label="Provider"
                name="providerId"
                defaultValue={candidate.providerId ?? ''}
                options={[
                  { value: '', label: 'Not linked' },
                  ...providers.map((provider) => ({ value: provider.id, label: provider.name })),
                ]}
                errors={errors?.providerId}
              />
              <SelectField
                label="Category"
                name="categoryId"
                defaultValue=""
                options={[
                  { value: '', label: 'Not categorised' },
                  ...categories.map((category) => ({
                    value: category.id,
                    label: category.parentName
                      ? `${category.parentName} → ${category.name}`
                      : category.name,
                  })),
                ]}
                errors={errors?.categoryId}
              />
              <SelectField
                label="Country"
                name="countryCode"
                defaultValue={defaultCountryCode ?? ''}
                options={[
                  { value: '', label: 'Not stated' },
                  ...countries.map((country) => ({ value: country.code, label: country.name })),
                ]}
                errors={errors?.countryCode}
                hint="Defaults to the source's country. Change it only when the provider says otherwise."
              />
              <TextareaField
                label="Public summary"
                name="summary"
                rows={3}
                maxLength={400}
                errors={errors?.summary}
                hint="At least 20 characters are needed before the record can be published."
              />
              <SelectField
                label="Currency"
                name="currencyCode"
                defaultValue={candidate.currencyCode ?? ''}
                options={[
                  { value: '', label: 'Not stated' },
                  ...currencies.map((currency) => ({
                    value: currency.code,
                    label: `${currency.code} — ${currency.name}`,
                  })),
                ]}
                errors={errors?.currencyCode}
              />
              <Field
                label="Fixed award amount"
                name="amountFixed"
                defaultValue=""
                errors={errors?.amountFixed}
                hint="Leave blank unless the source states an exact amount."
              />
              <Field
                label="Closing date and time"
                name="closesAt"
                defaultValue=""
                errors={errors?.closesAt}
                hint="As the provider states it, for example 2027-03-31T17:00."
              />
              <Field
                label="Deadline timezone"
                name="deadlineTimezone"
                defaultValue="Africa/Lagos"
                errors={errors?.deadlineTimezone}
                hint="IANA zone the deadline is stated in."
              />
              <Field
                label="Official application URL"
                name="officialUrl"
                type="url"
                required
                defaultValue={candidate.sourceUrl}
                errors={errors?.officialUrl}
              />
              <TextareaField
                label="Review note"
                name="notes"
                id="import-notes"
                rows={2}
                maxLength={1_000}
                errors={errors?.notes}
              />

              <SubmitButton>Create draft from this record</SubmitButton>
            </form>
          </FormSection>

          <FormSection
            title="Reject this record"
            description="Rejecting keeps the record and its source for the audit trail. It can be rediscovered later."
          >
            <form action={rejectAction} className="space-y-4">
              <HiddenInput name="csrfToken" value={csrfToken} />
              <HiddenInput name="candidateId" value={candidate.id} />
              <FormStatus state={rejectState} />
              <TextareaField
                label="Why is it not usable?"
                name="notes"
                id="reject-notes"
                rows={2}
                maxLength={1_000}
                hint="Optional, but useful for the next reviewer."
              />
              <SubmitButton variant="secondary">Reject record</SubmitButton>
            </form>
          </FormSection>
        </>
      ) : (
        <p className="text-sm text-muted">
          This record is {candidate.status.replace('_', ' ')} and no longer needs a decision.
        </p>
      )}
    </div>
  );
}
