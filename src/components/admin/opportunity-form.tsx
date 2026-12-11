'use client';

import { useActionState } from 'react';
import {
  createOpportunityAction,
  updateOpportunityAction,
} from '@/app/actions/opportunity-actions';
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
import { utcToWallClock } from '@/lib/datetime';
import type { ActionResult } from '@/modules/identity/current-user';
import {
  APPLICANT_TYPE_LABELS,
  DATA_CONFIDENCE_LABELS,
  FUNDING_CERTAINTY_LABELS,
  FUNDING_MODEL_LABELS,
  GEOGRAPHIC_SCOPE_LABELS,
  SELECTABLE_FUNDING_TYPES,
  fundingTypeLabel,
} from '@/modules/opportunities/labels';
import type {
  ApplicantType,
  DataConfidence,
  FundingCertainty,
  FundingModel,
  FundingType,
  GeographicScope,
} from '@/server/db/schema/enums';

const IDLE: ActionResult = { status: 'idle' };

export type OpportunityFormOptions = {
  categories: { id: string; name: string; parentName: string | null }[];
  providers: { id: string; name: string }[];
  sources: { id: string; name: string }[];
  countries: { code: string; name: string }[];
  currencies: { code: string; name: string }[];
};

export type OpportunityFormInitial = {
  id?: string;
  slug: string;
  title: string;
  summary: string | null;
  description: string | null;
  fundingType: FundingType;
  fundingModel: FundingModel | null;
  categoryId: string | null;
  providerId: string | null;
  sourceId: string | null;
  currencyCode: string | null;
  amountMin: string | null;
  amountMax: string | null;
  amountFixed: string | null;
  amountIsEstimate: boolean;
  fundingCertainty: FundingCertainty;
  equityPercent: string | null;
  loanInterestRatePercent: string | null;
  loanRepaymentTerms: string | null;
  disbursementSchedule: string | null;
  programmeBudgetAmount: string | null;
  programmeBudgetCurrencyCode: string | null;
  awardsAvailable: number | null;
  fundingDurationMonths: number | null;
  geographicScope: GeographicScope;
  countryCode: string | null;
  regionCode: string | null;
  applicantTypes: string[];
  eligibilitySummary: string | null;
  opensAt: Date | null;
  closesAt: Date | null;
  deadlineTimezone: string | null;
  officialUrl: string;
  dataConfidence: DataConfidence;
};

const APPLICANT_OPTIONS = Object.entries(APPLICANT_TYPE_LABELS) as [ApplicantType, string][];

const FUNDING_TYPE_OPTIONS = SELECTABLE_FUNDING_TYPES.map((type) => ({
  value: type,
  label: fundingTypeLabel(type),
}));

const FUNDING_MODEL_OPTIONS = [
  { value: '', label: 'Not stated' },
  ...(Object.entries(FUNDING_MODEL_LABELS) as [FundingModel, string][]).map(([value, label]) => ({
    value,
    label,
  })),
];

const CERTAINTY_OPTIONS = (
  Object.entries(FUNDING_CERTAINTY_LABELS) as [FundingCertainty, string][]
).map(([value, label]) => ({ value, label }));

const CONFIDENCE_OPTIONS = (
  Object.entries(DATA_CONFIDENCE_LABELS) as [DataConfidence, string][]
).map(([value, label]) => ({ value, label }));

const SCOPE_OPTIONS = (Object.entries(GEOGRAPHIC_SCOPE_LABELS) as [GeographicScope, string][]).map(
  ([value, label]) => ({ value, label }),
);

export type OpportunityFormActions = {
  create: (state: ActionResult, formData: FormData) => Promise<ActionResult>;
  update: (state: ActionResult, formData: FormData) => Promise<ActionResult>;
};

export function OpportunityForm({
  csrfToken,
  options,
  initial,
  actions,
  providerMode = false,
  organisationSlug,
}: {
  csrfToken: string;
  options: OpportunityFormOptions;
  initial?: OpportunityFormInitial;
  /** Provider pages pass the provider-scoped actions; admin pages use the defaults. */
  actions?: OpportunityFormActions;
  providerMode?: boolean;
  /** Required in provider mode: the actions resolve the provider from this slug. */
  organisationSlug?: string;
}) {
  const isEdit = Boolean(initial?.id);
  const [state, action] = useActionState(
    isEdit
      ? (actions?.update ?? updateOpportunityAction)
      : (actions?.create ?? createOpportunityAction),
    IDLE,
  );

  const timezone = initial?.deadlineTimezone ?? '';

  return (
    <form action={action} className="space-y-6">
      <HiddenInput name="csrfToken" value={csrfToken} />
      {organisationSlug ? <HiddenInput name="organisationSlug" value={organisationSlug} /> : null}
      {initial?.id ? <HiddenInput name="opportunityId" value={initial.id} /> : null}
      <FormStatus state={state} />

      <FormSection
        title="Opportunity"
        description="Record what the provider actually published. Leave anything unstated blank rather than guessing."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Title"
            name="title"
            required
            maxLength={200}
            defaultValue={initial?.title}
            errors={state.fieldErrors?.title}
          />
          <Field
            label="Slug"
            name="slug"
            required
            maxLength={120}
            defaultValue={initial?.slug}
            hint="Lowercase words separated by hyphens. Used in the public URL."
            errors={state.fieldErrors?.slug}
          />
        </div>
        <div className="mt-4 space-y-4">
          <TextareaField
            label="Public summary"
            name="summary"
            rows={2}
            maxLength={400}
            defaultValue={initial?.summary ?? ''}
            hint="One or two sentences. At least 20 characters are required before publication."
            errors={state.fieldErrors?.summary}
          />
          <TextareaField
            label="Full description"
            name="description"
            rows={6}
            maxLength={20_000}
            defaultValue={initial?.description ?? ''}
            errors={state.fieldErrors?.description}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              label="Funding type"
              name="fundingType"
              options={FUNDING_TYPE_OPTIONS}
              defaultValue={initial?.fundingType ?? 'grant'}
              errors={state.fieldErrors?.fundingType}
            />
            <SelectField
              label="Funding model"
              name="fundingModel"
              options={FUNDING_MODEL_OPTIONS}
              defaultValue={initial?.fundingModel ?? ''}
              hint="How the money is provided, when the provider says so."
              errors={state.fieldErrors?.fundingModel}
            />
            <SelectField
              label="Category"
              name="categoryId"
              options={[
                { value: '', label: 'No category' },
                ...options.categories.map((category) => ({
                  value: category.id,
                  label: category.parentName
                    ? `${category.parentName} › ${category.name}`
                    : category.name,
                })),
              ]}
              defaultValue={initial?.categoryId ?? ''}
              errors={state.fieldErrors?.categoryId}
            />
            <SelectField
              label="Data confidence"
              name="dataConfidence"
              options={CONFIDENCE_OPTIONS}
              defaultValue={initial?.dataConfidence ?? 'unknown'}
              hint="Your assessment of the record's reliability. Not a substitute for verification."
              errors={state.fieldErrors?.dataConfidence}
            />
          </div>
          <Field
            label="Official application URL"
            name="officialUrl"
            type="url"
            required
            defaultValue={initial?.officialUrl}
            errors={state.fieldErrors?.officialUrl}
          />
        </div>
      </FormSection>

      <FormSection
        title="Provenance"
        description="Every opportunity needs a source before it can be published. Providers and sources must already exist."
      >
        {providerMode ? (
          <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4 text-sm text-muted">
            <p>
              Provider: <span className="text-white">{options.providers[0]?.name ?? '—'}</span>
            </p>
            <p className="mt-1">
              Source: <span className="text-white">{options.sources[0]?.name ?? '—'}</span>
            </p>
            <p className="mt-2 text-xs">
              Provenance is fixed to your provider account. Platform staff verify the source before
              any programme can be published.
            </p>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              label="Funding provider"
              name="providerId"
              options={[
                { value: '', label: 'No provider recorded' },
                ...options.providers.map((provider) => ({
                  value: provider.id,
                  label: provider.name,
                })),
              ]}
              defaultValue={initial?.providerId ?? ''}
              errors={state.fieldErrors?.providerId}
            />
            <SelectField
              label="Source"
              name="sourceId"
              options={[
                { value: '', label: 'No source recorded' },
                ...options.sources.map((source) => ({ value: source.id, label: source.name })),
              ]}
              defaultValue={initial?.sourceId ?? ''}
              errors={state.fieldErrors?.sourceId}
            />
          </div>
        )}
        {options.providers.length === 0 || options.sources.length === 0 ? (
          <p className="mt-3 text-xs text-amber-200">
            No providers or sources exist yet. Publication is blocked until a verified source is
            recorded.
          </p>
        ) : null}
      </FormSection>

      <FormSection
        title="Who can apply"
        description="Select every applicant type the provider accepts. Add detailed requirements after saving."
      >
        <fieldset>
          <legend className="sr-only">Eligible applicant types</legend>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {APPLICANT_OPTIONS.map(([value, label]) => (
              <label key={value} className="flex items-start gap-2.5 text-sm text-cream">
                <input
                  type="checkbox"
                  name="applicantTypes"
                  value={value}
                  defaultChecked={initial?.applicantTypes.includes(value)}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded-sm border border-line bg-ink-900 accent-gold-500"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="mt-4">
          <TextareaField
            label="Eligibility summary"
            name="eligibilitySummary"
            rows={3}
            maxLength={4_000}
            defaultValue={initial?.eligibilitySummary ?? ''}
            hint="What the provider states in prose. Structured requirements are added after saving."
            errors={state.fieldErrors?.eligibilitySummary}
          />
        </div>
      </FormSection>

      <FormSection
        title="Financial details"
        description="Amounts use exact decimals, never floating point. Leave unknown values blank."
      >
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <SelectField
            label="Currency"
            name="currencyCode"
            options={[
              { value: '', label: 'Not stated' },
              ...options.currencies.map((currency) => ({
                value: currency.code,
                label: `${currency.code} — ${currency.name}`,
              })),
            ]}
            defaultValue={initial?.currencyCode ?? ''}
            errors={state.fieldErrors?.currencyCode}
          />
          <Field
            label="Minimum award"
            name="amountMin"
            defaultValue={initial?.amountMin ?? ''}
            errors={state.fieldErrors?.amountMin}
          />
          <Field
            label="Maximum award"
            name="amountMax"
            defaultValue={initial?.amountMax ?? ''}
            errors={state.fieldErrors?.amountMax}
          />
          <Field
            label="Fixed award amount"
            name="amountFixed"
            defaultValue={initial?.amountFixed ?? ''}
            hint="Use instead of a range when the provider states one exact amount."
            errors={state.fieldErrors?.amountFixed}
          />
          <SelectField
            label="Funding certainty"
            name="fundingCertainty"
            options={CERTAINTY_OPTIONS}
            defaultValue={initial?.fundingCertainty ?? 'unknown'}
            errors={state.fieldErrors?.fundingCertainty}
          />
          <Field
            label="Awards available"
            name="awardsAvailable"
            defaultValue={initial?.awardsAvailable?.toString() ?? ''}
            hint="Only when the provider confirms a number."
            errors={state.fieldErrors?.awardsAvailable}
          />
          <Field
            label="Equity percentage"
            name="equityPercent"
            defaultValue={initial?.equityPercent ?? ''}
            errors={state.fieldErrors?.equityPercent}
          />
          <Field
            label="Interest rate percentage"
            name="loanInterestRatePercent"
            defaultValue={initial?.loanInterestRatePercent ?? ''}
            errors={state.fieldErrors?.loanInterestRatePercent}
          />
          <Field
            label="Funding duration (months)"
            name="fundingDurationMonths"
            defaultValue={initial?.fundingDurationMonths?.toString() ?? ''}
            errors={state.fieldErrors?.fundingDurationMonths}
          />
          <Field
            label="Programme budget"
            name="programmeBudgetAmount"
            defaultValue={initial?.programmeBudgetAmount ?? ''}
            errors={state.fieldErrors?.programmeBudgetAmount}
          />
          <SelectField
            label="Programme budget currency"
            name="programmeBudgetCurrencyCode"
            options={[
              { value: '', label: 'Not stated' },
              ...options.currencies.map((currency) => ({
                value: currency.code,
                label: `${currency.code} — ${currency.name}`,
              })),
            ]}
            defaultValue={initial?.programmeBudgetCurrencyCode ?? ''}
            errors={state.fieldErrors?.programmeBudgetCurrencyCode}
          />
        </div>
        <div className="mt-4 space-y-4">
          <CheckboxField
            label="The published amount is an estimate, not a confirmed figure"
            name="amountIsEstimate"
            defaultChecked={initial?.amountIsEstimate}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextareaField
              label="Repayment terms"
              name="loanRepaymentTerms"
              rows={2}
              maxLength={2_000}
              defaultValue={initial?.loanRepaymentTerms ?? ''}
              errors={state.fieldErrors?.loanRepaymentTerms}
            />
            <TextareaField
              label="Disbursement schedule"
              name="disbursementSchedule"
              rows={2}
              maxLength={2_000}
              defaultValue={initial?.disbursementSchedule ?? ''}
              errors={state.fieldErrors?.disbursementSchedule}
            />
          </div>
        </div>
      </FormSection>

      <FormSection title="Geography and deadlines">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <SelectField
            label="Geographic scope"
            name="geographicScope"
            options={SCOPE_OPTIONS}
            defaultValue={initial?.geographicScope ?? 'national'}
            errors={state.fieldErrors?.geographicScope}
          />
          <SelectField
            label="Country"
            name="countryCode"
            options={[
              { value: '', label: 'Not stated' },
              ...options.countries.map((country) => ({
                value: country.code,
                label: country.name,
              })),
            ]}
            defaultValue={initial?.countryCode ?? ''}
            errors={state.fieldErrors?.countryCode}
          />
          <Field
            label="Region code"
            name="regionCode"
            defaultValue={initial?.regionCode ?? ''}
            hint="Required for regional opportunities, e.g. africa."
            errors={state.fieldErrors?.regionCode}
          />
          <Field
            label="Opens"
            name="opensAt"
            type="text"
            defaultValue={utcToWallClock(initial?.opensAt, timezone)}
            hint="Format YYYY-MM-DDTHH:mm, read in the deadline timezone."
            errors={state.fieldErrors?.opensAt}
          />
          <Field
            label="Closes"
            name="closesAt"
            type="text"
            defaultValue={utcToWallClock(initial?.closesAt, timezone)}
            hint="Format YYYY-MM-DDTHH:mm, read in the deadline timezone."
            errors={state.fieldErrors?.closesAt}
          />
          <Field
            label="Deadline timezone"
            name="deadlineTimezone"
            defaultValue={timezone}
            hint="IANA name such as Africa/Lagos. Leave blank when the provider states none."
            errors={state.fieldErrors?.deadlineTimezone}
          />
        </div>
      </FormSection>

      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton pendingLabel={isEdit ? 'Saving…' : 'Creating…'}>
          {isEdit ? 'Save changes' : 'Create draft'}
        </SubmitButton>
        <p className="text-xs text-muted">
          New records start as drafts. They reach the public catalogue only after verification and
          approval.
        </p>
      </div>
    </form>
  );
}
