'use client';

import { useActionState } from 'react';
import { updateOrganisationSecuritySettingsAction } from '@/app/actions/organisation-security-actions';
import { CheckboxField, HiddenInput, SelectField, FormSection } from '@/components/ui/field';
import { FormStatus } from '@/components/ui/form-status';
import { SubmitButton } from '@/components/ui/submit-button';
import type { ActionResult } from '@/modules/identity/current-user';

const IDLE: ActionResult = { status: 'idle' };

export type SecurityContactOption = { value: string; label: string };

/**
 * The organisation's security preferences.
 *
 * Every field here narrows what members see or chooses who is told about a
 * finding. Nothing on this form can switch off a platform control, and the copy
 * says so rather than leaving the reader to guess.
 */
export function OrganisationSecuritySettingsForm({
  csrfToken,
  organisationId,
  slug,
  members,
  settings,
}: {
  csrfToken: string;
  organisationId: string;
  slug: string;
  members: SecurityContactOption[];
  settings: {
    contactUserId: string | null;
    notifyNewFindings: boolean;
    memberDetail: 'summary' | 'detailed';
  };
}) {
  const [state, action] = useActionState(updateOrganisationSecuritySettingsAction, IDLE);

  return (
    <form action={action} className="space-y-6">
      <HiddenInput name="csrfToken" value={csrfToken} />
      <HiddenInput name="organisationId" value={organisationId} />
      <HiddenInput name="slug" value={slug} />
      <FormStatus state={state} />

      <FormSection
        title="Security contact"
        description="The member who is told, in-app, when a finding names this organisation. Only an active member can be chosen."
      >
        <SelectField
          label="Security contact"
          name="contactUserId"
          options={[{ value: '', label: 'No contact' }, ...members]}
          defaultValue={settings.contactUserId ?? ''}
        />
      </FormSection>

      <FormSection
        title="Notifications"
        description="In-app only. CARAVAN has no email, SMS or push provider, so this setting never sends a message outside the platform."
      >
        <CheckboxField
          label="Notify the security contact when a finding names this organisation"
          name="notifyNewFindings"
          defaultChecked={settings.notifyNewFindings}
          hint="A notification says where to look. It never contains the finding itself."
        />
      </FormSection>

      <FormSection
        title="What members see"
        description="This can only narrow the view. Owners and administrators always see the full record."
      >
        <SelectField
          label="Member detail"
          name="memberDetail"
          options={[
            { value: 'summary', label: 'Summary — counts, categories and status only' },
            { value: 'detailed', label: 'Detailed — finding text and investigation titles' },
          ]}
          defaultValue={settings.memberDetail}
        />
        <p className="mt-3 text-xs leading-relaxed text-muted">
          No option here changes a platform policy, a detection rule, an investigation or a
          deadline. Those are decided by CARAVAN and cannot be overridden by an organisation.
        </p>
      </FormSection>

      <div className="flex items-center gap-3">
        <SubmitButton>Save security preferences</SubmitButton>
      </div>
    </form>
  );
}
