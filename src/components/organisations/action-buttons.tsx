import {
  declineInvitationAction,
  leaveOrganisationAction,
  removeMemberAction,
  revokeInvitationAction,
} from '@/app/actions/organisation-actions';

const QUIET_BUTTON =
  'rounded-sm border border-line-strong px-3 py-1.5 text-xs text-muted-strong transition-colors hover:border-gold-500 hover:text-cream';

export function RevokeInvitationButton({
  csrfToken,
  organisationId,
  slug,
  invitationId,
}: {
  csrfToken: string;
  organisationId: string;
  slug: string;
  invitationId: string;
}) {
  return (
    <form action={revokeInvitationAction}>
      <input type="hidden" name="csrfToken" value={csrfToken} />
      <input type="hidden" name="organisationId" value={organisationId} />
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="invitationId" value={invitationId} />
      <button type="submit" className={QUIET_BUTTON}>
        Withdraw
      </button>
    </form>
  );
}

export function RemoveMemberButton({
  csrfToken,
  organisationId,
  slug,
  membershipId,
  name,
}: {
  csrfToken: string;
  organisationId: string;
  slug: string;
  membershipId: string;
  name: string;
}) {
  return (
    <form action={removeMemberAction}>
      <input type="hidden" name="csrfToken" value={csrfToken} />
      <input type="hidden" name="organisationId" value={organisationId} />
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="membershipId" value={membershipId} />
      <button
        type="submit"
        className={QUIET_BUTTON}
        aria-label={`Remove ${name} from the organisation`}
      >
        Remove
      </button>
    </form>
  );
}

export function LeaveOrganisationButton({
  csrfToken,
  organisationId,
  slug,
}: {
  csrfToken: string;
  organisationId: string;
  slug: string;
}) {
  return (
    <form action={leaveOrganisationAction}>
      <input type="hidden" name="csrfToken" value={csrfToken} />
      <input type="hidden" name="organisationId" value={organisationId} />
      <input type="hidden" name="slug" value={slug} />
      <button type="submit" className={QUIET_BUTTON}>
        Leave organisation
      </button>
    </form>
  );
}

export function DeclineInvitationButton({
  csrfToken,
  token,
}: {
  csrfToken: string;
  token: string;
}) {
  return (
    <form action={declineInvitationAction}>
      <input type="hidden" name="csrfToken" value={csrfToken} />
      <input type="hidden" name="token" value={token} />
      <button type="submit" className={QUIET_BUTTON}>
        Decline
      </button>
    </form>
  );
}
