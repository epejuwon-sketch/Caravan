# Funding-provider, institutional and partner portals

Milestone 10 gives funding providers a place to act inside CARAVAN, gives institutions a summary of
their own activity, and gives partner organisations a narrow, revocable read of one record. Nothing
here publishes a record, confirms an award, moves money or sends email.

## What exists

| Area                        | Module                                 | Entry point                                  |
| --------------------------- | -------------------------------------- | -------------------------------------------- |
| Provider account and access | `src/modules/provider/access.ts`       | `getProviderContext` (every provider page)   |
| Verification                | `src/modules/provider/verification.ts` | `/provider/[slug]/verification`              |
| Platform verification queue | `src/modules/provider/verification.ts` | `/admin/providers`                           |
| Programmes                  | `src/modules/provider/programmes.ts`   | `/provider/[slug]/programmes`                |
| Applications                | `src/modules/provider/applications.ts` | `/provider/[slug]/applications`              |
| Provider AURIELA            | `src/modules/provider/assistant.ts`    | Application and programme pages              |
| Partner grants              | `src/modules/provider/partners.ts`     | `/partners`, programme and application pages |
| Institution overview        | `src/modules/provider/dashboard.ts`    | `/institutions`                              |
| Server actions              | `src/app/actions/provider-actions.ts`  | Provider and admin forms                     |

## A provider is an organisation

There is no separate provider identity. A provider is an existing organisation (`organisations`) with
a `provider_accounts` row pointing at a `funding_providers` record. Membership, invitations, roles
and permissions are the organisation's own. `getProviderContext` requires all of:

1. an active membership of the organisation named by the slug,
2. a provider account attached to that organisation,
3. the requested permission for the actor's organisation role.

If any of the three fails the context is `null` and the caller returns "not found". A page must never
query provider tables directly to decide what to show.

## Verification lifecycle

```
unverified ──claim──▶ pending_review ──approve──▶ verified ──suspend──▶ suspended
                          │                          ▲                    │
                          └──reject──▶ rejected ─────┘        reinstate ──┘
                                                              revoke ──▶ unverified
```

Rules enforced in `verification.ts`:

- Only an organisation type that can be a funding provider may claim.
- Evidence text is required (at least 10 characters) and the website must be an `http(s)` URL.
- A decision needs `platform.providers.verify`, and the deciding actor must not be an active member
  of the claiming organisation. Self-approval is refused.
- Every decision appends a `provider_verification_events` row; the previous verification is kept in
  the history instead of being overwritten.
- Re-submitting after a change returns the account to `pending_review`.

An unverified or expired provider may draft programmes but cannot submit them for review
(`submitProviderProgramme` checks `isVerifiedProvider`).

### Starting a claim

A provider account is created _by_ the claim, so `/provider/[slug]/verification` cannot require one.
`loadProviderClaimPage` (`claim.ts`) is the only loader that tolerates a missing account: it opens for
an active member holding `provider.verification.submit` when the organisation is a provider category
and has no account yet, and falls back to the normal account view once the claim exists. Every other
provider page still uses `loadProviderPage`. `/provider` lists the organisations the viewer may claim
(`listClaimableOrganisations` in `access.ts`), so a first-time provider has an entry point.

## Programmes

`createProviderProgramme` always overrides three fields from the provider's own context: `providerId`,
`sourceId` (its first active source) and `ownerOrganisationId`. The record is created as
`publicationStatus: 'draft'` and `verificationStatus: 'unverified'`. The provider can edit a draft,
rejected, in-review or published record, attach eligibility requirements, then submit or withdraw.
Publication itself stays a platform action: the provider form never offers it, and the platform
review queue reports the same publication blockers the admin console uses.

`getProviderProgramme` returns the programme, its requirements, its revision history, its application
count, the publication blockers and whether this member may still edit it.

The blockers a provider sees exclude the checks only staff can clear — source verification, the last
verified date and revalidation — because those are platform work, not provider work
(`isStaffOnlyBlocker` in `opportunities/validation.ts`). Everything else, such as a missing summary or
eligibility, is reported to the provider before they submit. Submitting with provider-side blockers
still succeeds: the record moves to `in_review` and the notice names what staff will also check.

## Applications

`listProviderApplications` starts from the programmes the organisation owns and joins applications to
them. An application to another provider's programme is not returned, and `loadProviderApplication`
returns `null` for it — the caller cannot tell a missing record from a forbidden one.

Visibility inside one application:

| Item                          | Reviewer | Admin/owner | Applicant |
| ----------------------------- | -------- | ----------- | --------- |
| Applicant profile summary     | yes      | yes         | yes       |
| Documents                     | yes      | yes         | yes       |
| Shared messages               | yes      | yes         | yes       |
| Internal notes                | yes      | yes         | never     |
| Recorded, unreleased decision | yes      | yes         | never     |
| Released decision             | yes      | yes         | yes       |
| Partner grant                 | no       | yes         | no        |

A plain `member` holds no `provider.applications.read` permission at all.

Decisions are recorded with `release: false` by default. `releaseProviderDecision` sets `releasedAt`,
notifies the applicant and is the only way a decision becomes visible to them.

## Partner grants

`partner_access_grants` shares exactly one record with another organisation:

- `scope = 'opportunity'` — the programme's provider shares the programme.
- `scope = 'application'` — either the applicant's organisation (`org.applications.manage`) or the
  programme's owner (`provider.decisions.record`) shares one application.

A grant is read-only. `loadPartnerApplication` returns the applicant name, status, submission date and
documents; internal notes and decisions are not part of the query. A grant is time-boxed if an expiry
is given, and `revokePartnerGrant` ends it immediately from the programme or application page
(`RevokeGrantForm` sits next to each active grant). An application-level grant deliberately does
not grant provider permissions — the partner cannot record a decision or see the queue.

## Provider AURIELA

`buildProviderAssistantContext` assembles a `ProviderContext` from the resolved access record, so the
assistant can only read what the viewer may read: internal notes are excluded unless the viewer may
review, and the provider's own decision is presented as the provider's record, never as CARAVAN's
recommendation. Drafts are returned to the caller as `draft` text for a human to copy; nothing is
applied, sent or submitted.

## Tests

- `tests/integration/provider.test.ts` — claim listing, verification decisions, programme lifecycle,
  applicant visibility, partner grants.
- `tests/e2e/provider-portal.spec.ts` — the whole portal against a real database: claim, platform
  approval, programme draft and submission, applicant decision, partner sharing and revocation.

## Not implemented

- No publication from the portal; platform verification still gates the catalogue.
- No award confirmation, disbursement, invoice or payment.
- No email or push delivery — notifications are in-app rows.
- No provider-level analytics beyond the counts on the programme and application lists.
- No appeal flow for a suspended or revoked account.
