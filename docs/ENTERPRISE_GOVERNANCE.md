# Enterprise governance

How CARAVAN administers organisations, reviewers, integrations and records without
weakening the rules that keep its claims true. This document describes what the code
does today and, in the last section, what it deliberately does not do yet.

Related: `docs/ENGINEERING_GOVERNANCE.md` (status vocabulary, definition of done),
`docs/AUTHORISATION.md` (organisation roles), `docs/SECURITY.md`, and the root
`CARAVAN_VERIFICATION_LEDGER.md` for evidence.

## 1. Two separate permission systems

CARAVAN never mixes organisation membership with platform operations.

| System                   | Held by                                      | Identified by                                            | Stored in                       |
| ------------------------ | -------------------------------------------- | -------------------------------------------------------- | ------------------------------- |
| Organisation permissions | members of an organisation                   | role name (`owner`, `administrator`, `member`, `viewer`) | `organisation_memberships.role` |
| Reviewer permissions     | operators granted access by another operator | explicit permission strings                              | `reviewers.permissions`         |

A reviewer grant is a set of strings, never a role name. Reading the review queue and
publishing an opportunity are separate permissions on purpose.

Organisation permissions are resolved from the matrix in
`src/modules/authz/permissions.ts` on every call. They are not cached in a session, so
removing a member takes effect immediately.

### Organisation roles

| Permission                                     | owner | administrator | member | viewer |
| ---------------------------------------------- | ----- | ------------- | ------ | ------ |
| `organisation:view`                            | yes   | yes           | yes    | yes    |
| `organisation:edit`                            | yes   | yes           | —      | —      |
| `organisation:manage_members`                  | yes   | yes           | —      | —      |
| `organisation:transfer_ownership`              | yes   | —             | —      | —      |
| `organisation:archive`                         | yes   | —             | —      | —      |
| `organisation:billing_view` / `billing_manage` | yes   | yes           | —      | —      |
| `organisation:view_reports`                    | yes   | yes           | yes    | —      |
| `organisation:view_audit`                      | yes   | yes           | —      | —      |
| `application:view`                             | yes   | yes           | yes    | —      |
| `application:modify` / `submit`                | yes   | yes           | —      | —      |
| `application:manage_tasks`                     | yes   | yes           | yes    | —      |
| `application:manage_finances`                  | yes   | yes           | —      | —      |

`viewer` cannot see applications because applications contain applicant data. Financial
figures are returned only to roles that may see billing, even where a report is visible
to `member`.

## 2. Reviewer grants and administrative areas

Reviewer permissions (`src/modules/review/permissions.ts`) include:

- review queue and candidate handling: `review_queue.read`, `review_candidate.*`,
  `review_evidence.*`, `review_duplicate.resolve`;
- opportunity lifecycle: `review_opportunity.verify|reject|archive|publish|withdraw`;
- sources and discovery: `source.read`, `source.manage`, `review_source.recheck`,
  `discovery.run`;
- applications: `application.review`;
- readiness claims: `readiness.review`;
- commercial: `commercial.manage`;
- audit and governance: `audit.read`, `data.export`, `data.governance`;
- operations: `platform.operate`, `security.oversight`.

Administrative pages are gated by the permission that matches the work, not by "is an
admin":

| Area               | Route                    | Permission                                                            |
| ------------------ | ------------------------ | --------------------------------------------------------------------- |
| Overview           | `/admin`                 | any of the overview permissions (see `src/modules/admin/overview.ts`) |
| Application review | `/admin/applications`    | `application.review`                                                  |
| Readiness claims   | `/admin/readiness`       | `readiness.review`                                                    |
| Organisations      | `/admin/organisations`   | `platform.operate`                                                    |
| Commercial         | `/admin/commercial`      | `commercial.manage`                                                   |
| Integrations       | `/admin/integrations`    | `platform.operate` to read; test/approve also require it              |
| Audit              | `/admin/audit`           | `audit.read`; export additionally `data.export`                       |
| Security           | `/admin/security`        | `security.oversight`                                                  |
| Data governance    | `/admin/data-governance` | `data.governance`                                                     |

`getAdminOverview` refuses a grant whose permissions cover no administrative area, so a
reviewer with only `review_evidence.accept` cannot enter `/admin`.

## 3. Independence rules

- **Readiness claims.** Nobody reviews their own claim, including an administrator who
  is also the applicant. The decision is stored in separate columns from the applicant's
  own `status`, so "claimed" and "reviewed" never collapse into one field.
- **Price approval.** A price cannot be activated before approval, and the submitter
  cannot approve their own price.
- **Integration approval.** Production use is approved by an operator and recorded; the
  approval is a separate action from a successful connection test.

## 4. Integrations: recorded state, runtime truth

The catalogue of supported integrations lives in code
(`src/modules/integrations/catalogue.ts`). The database stores only what an operator
recorded (`integration_records`).

- Saving configuration never marks a provider connected. A non-secret save is
  `PENDING_VERIFICATION`.
- A provider becomes `CONNECTED` only after a connection test passed and the test result
  was recorded.
- If the environment variable a provider depends on disappears, a `CONNECTED` record is
  reported as `DEGRADED` with a note naming what is missing.
- A failed test records `DEGRADED` with an error category (`unauthorized`, `network_error`,
  `unexpected_response`, `unsupported`, `not_configured`), never a raw provider body.
- Secret values are never written to the database or returned by an API. Only the
  variable name and whether it is present are recorded.
- Production use requires an explicit approval action with a reason; the approval and
  the test are both audited.

Environment presence is not a connection test. `effectiveStatus` says so in the note it
returns when variables exist but no test has passed.

## 5. Audit trail

- Every administrative action that changes state writes an `audit_events` row inside the
  same transaction as the change.
- Audit rows are append-only; the query module has no update or delete path.
- Metadata is minimised before it leaves the server: keys such as `email`, `token`,
  `apikey`, `password`, `session` and registration identifiers are replaced with
  `[redacted]`, including inside nested objects.
- Organisation audit needs `organisation:view_audit`; the platform trail needs
  `audit.read`. Holding one never implies the other.
- Exporting the platform trail needs `audit.read` **and** `data.export`.
- Exports are CSV with a quoted-field writer; metadata is not exported.

## 6. Support access and data minimisation

- The support organisation list (`listOrganisationsForSupport`) selects legal name,
  display name, type, country, status and active member count. It does not select member
  emails or registration identifiers.
- Organisation reports exclude financial figures from `member`.
- The data-governance page reports counts of stored rows only. It does not estimate.

## 7. Organisation invitations

- An invitation stores a SHA-256 hash of the token, never the token itself.
- Tokens expire; an expired or revoked invitation cannot be accepted.
- Accepting an invitation upserts membership once; a second acceptance of the same token
  is `NOT_FOUND`.
- An administrator cannot invite an owner.
- The invitation list requires `organisation:manage_members`.

## 8. Change control for administrative surfaces

- New administrative areas must declare the permission they need and add it to the
  reviewer catalogue, with a description.
- A new permission is a migration (`ALTER TYPE … ADD VALUE`) and a seed update for any
  existing operator grant that should receive it. Do not widen an existing grant silently.
- Every administrative mutation needs a database test for the denied case as well as the
  allowed case, and an audit assertion.
- An administrative action that touches money requires a second permission and an
  approval record.

## 9. Limits and deliberate gaps

- **No MFA.** Reviewer accounts use the same password and session system as applicants.
  MFA for administrative accounts is not implemented.
- **No audit of read access.** Reads are not recorded; only state changes are.
- **Rate limits are per process.** `enforceRateLimit` uses an in-memory store, so limits
  are per instance and reset on deploy.
- **No retention job.** Retention policy text exists, but nothing deletes or archives
  rows on a schedule.
- **No break-glass path.** If the last operator loses access, recovery is a database
  operation performed outside the product.
- **Integration approvals are recorded, not enforced at charge time.** No charging code
  exists, so there is nothing to gate yet.
- **No background verification.** Connection tests run only when an operator triggers
  them; nothing polls provider health.
