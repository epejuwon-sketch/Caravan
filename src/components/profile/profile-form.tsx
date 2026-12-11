'use client';

import { useActionState } from 'react';
import { deleteProfileAction, saveProfileAction } from '@/app/actions/eligibility-actions';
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
import { APPLICANT_TYPE_LABELS, BUSINESS_STAGE_LABELS } from '@/modules/opportunities/labels';
import { PROFILE_REGISTRATION_STATUS_LABELS } from '@/modules/eligibility/labels';
import type { ApplicantProfile } from '@/server/db/schema';
import type { ApplicantType } from '@/server/db/schema/enums';

const IDLE: ActionResult = { status: 'idle' };

type Option = { value: string; label: string };

const BUSINESS_STAGES = Object.entries(BUSINESS_STAGE_LABELS).map(([value, label]) => ({
  value,
  label,
}));

function applicantTypeOptions(): Option[] {
  return (Object.keys(APPLICANT_TYPE_LABELS) as ApplicantType[]).map((type) => ({
    value: type,
    label: APPLICANT_TYPE_LABELS[type],
  }));
}

export function ProfileForm({
  csrfToken,
  profile,
  organisationId,
  countries,
  regions,
  currencies,
}: {
  csrfToken: string;
  profile: ApplicantProfile | null;
  organisationId: string | null;
  countries: Option[];
  regions: Option[];
  currencies: Option[];
}) {
  const [state, action] = useActionState(saveProfileAction, IDLE);
  const [deleteState, deleteAction] = useActionState(deleteProfileAction, IDLE);
  const organisationScoped = organisationId !== null;

  return (
    <div className="space-y-6">
      <FormStatus state={state} />

      <form action={action} className="space-y-6">
        <HiddenInput name="csrfToken" value={csrfToken} />
        {organisationId ? <HiddenInput name="organisationId" value={organisationId} /> : null}

        <FormSection
          title="Who is applying"
          description="The matching engine compares only what you enter here against the requirements each verified record states."
        >
          <div className="grid gap-5 sm:grid-cols-2">
            <SelectField
              label="Applicant type"
              name="applicantType"
              options={applicantTypeOptions()}
              defaultValue={profile?.applicantType ?? (organisationScoped ? 'sme' : 'individual')}
              hint="What you apply as. Funding records list the types they accept."
              errors={state.fieldErrors?.applicantType}
            />
            <SelectField
              label="Country"
              name="countryCode"
              options={countries}
              defaultValue={profile?.countryCode ?? 'NG'}
              errors={state.fieldErrors?.countryCode}
            />
            <SelectField
              label="Region (optional)"
              name="regionCode"
              options={[{ value: '', label: 'Not stated' }, ...regions]}
              defaultValue={profile?.regionCode ?? ''}
              errors={state.fieldErrors?.regionCode}
            />
            <Field
              label="Legal structure"
              name="legalStructure"
              defaultValue={profile?.legalStructure ?? ''}
              placeholder="e.g. Limited company, registered charity"
              hint="Only if a funding record asks about legal form."
              errors={state.fieldErrors?.legalStructure}
            />
            <SelectField
              label="Registration status"
              name="registrationStatus"
              options={Object.entries(PROFILE_REGISTRATION_STATUS_LABELS).map(([value, label]) => ({
                value,
                label,
              }))}
              defaultValue={profile?.registrationStatus ?? 'unknown'}
              errors={state.fieldErrors?.registrationStatus}
            />
            <Field
              label="Registration types"
              name="registrationTypes"
              defaultValue={profile?.registrationTypes.join(', ') ?? ''}
              placeholder="e.g. CAC, NGO board"
              hint="Comma separated. Compared with the registers a record names."
              errors={state.fieldErrors?.registrationTypes}
            />
          </div>
        </FormSection>

        <FormSection
          title="Your work"
          description="Sector, stage and purpose decide which programmes are relevant. Leave anything you prefer not to share blank."
        >
          <div className="grid gap-5 sm:grid-cols-2">
            <Field
              label="Founding year"
              name="foundedYear"
              type="number"
              defaultValue={profile?.foundedYear?.toString() ?? ''}
              placeholder="e.g. 2019"
              hint="Used for organisation-age requirements."
              errors={state.fieldErrors?.foundedYear}
            />
            <SelectField
              label="Business stage"
              name="businessStage"
              options={[{ value: '', label: 'Not stated' }, ...BUSINESS_STAGES]}
              defaultValue={profile?.businessStage ?? ''}
              errors={state.fieldErrors?.businessStage}
            />
            <Field
              label="Sectors"
              name="sectors"
              defaultValue={profile?.sectors.join(', ') ?? ''}
              placeholder="e.g. Agriculture, Renewable energy"
              hint="Comma separated, up to eight."
              errors={state.fieldErrors?.sectors}
            />
            <Field
              label="Team size"
              name="teamSize"
              type="number"
              defaultValue={profile?.teamSize?.toString() ?? ''}
              errors={state.fieldErrors?.teamSize}
            />
            <Field
              label="Project themes"
              name="projectThemes"
              defaultValue={profile?.projectThemes.join(', ') ?? ''}
              placeholder="e.g. Solar mini-grids, Financial inclusion"
              errors={state.fieldErrors?.projectThemes}
            />
            <Field
              label="Certifications"
              name="certifications"
              defaultValue={profile?.certifications.join(', ') ?? ''}
              placeholder="e.g. ISO 9001"
              errors={state.fieldErrors?.certifications}
            />
            <Field
              label="Education level"
              name="educationLevel"
              defaultValue={profile?.educationLevel ?? ''}
              placeholder="e.g. BSc, MSc"
              hint="Only compared when a record names a level."
              errors={state.fieldErrors?.educationLevel}
            />
            <Field
              label="Age"
              name="ageYears"
              type="number"
              defaultValue={profile?.ageYears?.toString() ?? ''}
              hint="Optional, and only used by age-limited programmes."
              errors={state.fieldErrors?.ageYears}
            />
          </div>
          <div className="mt-5">
            <TextareaField
              label="Funding purpose"
              name="fundingPurpose"
              defaultValue={profile?.fundingPurpose ?? ''}
              rows={3}
              maxLength={600}
              placeholder="What would the funding pay for?"
              errors={state.fieldErrors?.fundingPurpose}
            />
          </div>
        </FormSection>

        <FormSection
          title="Financials and matching preferences"
          description="Revenue is only compared when you switch financial matching on. CARAVAN never converts currencies."
        >
          <div className="grid gap-5 sm:grid-cols-3">
            <Field
              label="Annual revenue"
              name="annualRevenueAmount"
              defaultValue={profile?.annualRevenueAmount ?? ''}
              placeholder="e.g. 45000000"
              errors={state.fieldErrors?.annualRevenueAmount}
            />
            <SelectField
              label="Revenue currency"
              name="annualRevenueCurrencyCode"
              options={[{ value: '', label: 'Not stated' }, ...currencies]}
              defaultValue={profile?.annualRevenueCurrencyCode ?? ''}
              errors={state.fieldErrors?.annualRevenueCurrencyCode}
            />
            <Field
              label="Co-funding capacity (%)"
              name="coFundingCapacityPercent"
              type="number"
              defaultValue={profile?.coFundingCapacityPercent?.toString() ?? ''}
              hint="How much of a project you could fund yourself."
              errors={state.fieldErrors?.coFundingCapacityPercent}
            />
          </div>
          <div className="mt-5 space-y-3">
            <CheckboxField
              label="Use my profile for matching"
              name="matchingEnabled"
              defaultChecked={profile?.matchingEnabled ?? true}
              hint="Switch this off to keep the profile without seeing matches."
            />
            <CheckboxField
              label="Compare my revenue against revenue requirements"
              name="useFinancialsForMatching"
              defaultChecked={profile?.useFinancialsForMatching ?? false}
              hint="Off by default. While off, revenue requirements are reported as unknown, not failed."
            />
          </div>
        </FormSection>

        <div className="flex flex-wrap items-center gap-3">
          <SubmitButton pendingLabel="Saving…">
            {profile ? 'Save profile' : 'Create profile'}
          </SubmitButton>
          <p className="text-xs text-muted">
            Evaluations are recalculated from this profile; nothing is stored until you save a
            match.
          </p>
        </div>
      </form>

      {profile ? (
        <form
          action={deleteAction}
          className="rounded-sm border border-red-900/50 bg-red-950/20 p-5"
        >
          <HiddenInput name="csrfToken" value={csrfToken} />
          {organisationId ? <HiddenInput name="organisationId" value={organisationId} /> : null}
          <h2 className="font-display text-lg text-cream">Delete this profile</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Deletes the profile and every stored evaluation calculated from it. Your account and
            saved opportunities are not affected.
          </p>
          <div className="mt-4 space-y-3">
            <FormStatus state={deleteState} />
            <SubmitButton variant="danger" pendingLabel="Deleting…">
              Delete profile
            </SubmitButton>
          </div>
        </form>
      ) : null}
    </div>
  );
}
