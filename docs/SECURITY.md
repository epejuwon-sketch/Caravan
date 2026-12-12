# CARAVAN — Security and Data Handling

Milestone 1 establishes the principles, the permission model and the guardrails that later
milestones must follow. Nothing in this document claims a control that is not implemented; the
status column says what exists today.

## 1. Principles

1. **Server-side authorisation.** Every access decision happens on the server. The browser may hide
   a control, but hiding is never the control.
2. **Least privilege.** Roles grant the smallest capability set they need. Platform roles never
   imply organisation authority.
3. **Organisation isolation.** Organisation records are reachable only through an active membership
   of that exact organisation.
4. **Validate at the boundary.** Untrusted input is parsed into typed values before it reaches the
   database; invalid values are rejected or explicitly reported.
5. **Deny by default.** A missing session, missing membership or unknown permission means no.
6. **No secrets in code or in the browser.** Provider keys and database credentials come from the
   server environment only.

## 2. Permission model

Two independent matrices live in `src/modules/identity/permissions.ts`:

| Platform role | Capabilities                                                                                                      |
| ------------- | ----------------------------------------------------------------------------------------------------------------- |
| `member`      | Public discovery, own profile, own applications, own documents                                                    |
| `reviewer`    | Member capabilities + review queue, opportunity update, verification, approval, moderation, source management     |
| `admin`       | Reviewer capabilities + create opportunities, taxonomy management, user management, audit read, platform settings |
| `owner`       | Admin capabilities + integrations and billing                                                                     |

Milestone 3 splits the former single "publish" capability so the roles that change a record and the
role that approves it can be separated:

| Capability                        | member | reviewer | admin | owner |
| --------------------------------- | ------ | -------- | ----- | ----- |
| `platform.opportunities.create`   | no     | no       | yes   | yes   |
| `platform.opportunities.update`   | no     | yes      | yes   | yes   |
| `platform.opportunities.verify`   | no     | yes      | yes   | yes   |
| `platform.opportunities.approve`  | no     | yes      | yes   | yes   |
| `platform.opportunities.moderate` | no     | yes      | yes   | yes   |
| `platform.taxonomy.manage`        | no     | no       | yes   | yes   |

| Organisation role | Capabilities                                                                                 |
| ----------------- | -------------------------------------------------------------------------------------------- |
| `member`          | Read organisation, own applications and documents                                            |
| `reviewer`        | Member + read all organisation applications                                                  |
| `admin`           | Reviewer + update organisation, manage members, manage applications, read organisation audit |
| `owner`           | Admin + organisation billing                                                                 |

Guards:

- `authorizePlatform(actor, permission)` — platform scope only.
- `authorizeOrganisation(actor, organisationId, permission)` — requires an **active** membership of
  that organisation, then checks the organisation matrix. Invited, suspended and removed
  memberships are rejected.
- `canPlatform` / `canOrganisation` — pure predicates for UI hints; never a substitute for a guard.

Status: implemented and unit tested (14 tests covering escalation, cross-organisation access and
inactive memberships).

## 3. Insecure direct object references (IDOR)

The rule for every future endpoint: **derive scope from the session, then verify the requested
object belongs to that scope.** Never accept an organisation id, user id or document id as
authority.

- Organisation reads/writes must call `authorizeOrganisation` with the organisation id from the
  record being modified, after confirming the actor's membership.
- Repository functions must filter by owner or organisation id in SQL, not in JavaScript after
  loading rows.
- Tests must include the negative case: an administrator of organisation A attempting to read or
  change organisation B.

Status: guards implemented and unit tested; every organisation service in milestone 2 calls them
with the database-loaded actor, and integration tests assert cross-organisation denial.

## 3a. Applicant profiles and match data (milestone 7)

- A personal profile belongs to exactly one user and is never readable by anyone else, including
  platform staff acting outside a support action.
- An organisation profile is readable by active members and writable only by roles holding
  `org.update`. Services re-authorise the actor from the database-loaded membership on every call;
  an organisation id in a request is never authority.
- Evaluations inherit their profile's readers. They are written only by the owner's explicit save or
  explain action — never by rendering a page — and deleted with the profile.
- Audit events for profiles record field names and outcomes only. Revenue, age, certifications and
  free text are never written to `audit_events`.
- The AURIELA prompt receives verdicts and reasons, not raw profile values, so an explanation cannot
  leak figures the applicant did not choose to share with the assistant.

## 3b. Provider and partner boundaries (milestone 10)

- A provider is an organisation, not a second identity. `getProviderContext` requires an active
  membership, a provider account for that organisation, and the permission; anything less returns
  `null` and the page answers "not found".
- Provider pages derive the organisation from the slug, then re-check the actor's membership of that
  organisation. A provider member of organisation A cannot read organisation B's applications by
  changing an id in the URL — `loadProviderApplication` filters by the programmes the organisation
  owns and returns `null` otherwise.
- Applicant-facing data is filtered in the module, not the component: internal provider notes never
  leave `loadProviderApplication`, and `loadApplicantProviderActivity` returns only `shared` messages
  and decisions with `released_at` set.
- A partner grant is the only cross-organisation read of an application. It is scoped to one record,
  optionally time-boxed, revocable, and read-only — it grants no provider permission and no queue
  access. `hasPartnerGrantForApplication` deliberately ignores opportunity-level grants.
- Verification decisions require `platform.providers.verify` **and** that the deciding actor is not an
  active member of the claiming organisation. Self-approval is refused server-side.
- A provider's draft carries its own `ownerOrganisationId`, `providerId` and source; form input
  cannot set them. Publication remains a platform action.
- Provider write actions consume the `providerWrite` rate limit keyed by organisation; verification
  claims use `providerVerification`.
- Every provider and partner mutation writes an audit event (`provider.programme.*`,
  `provider.decision.*`, `provider.verification.*`, `partner.grant.*`) with the organisation id and a
  salted IP hash.

## 3c. Billing boundaries (milestone 11)

- Entitlements are derived from a subscription row in an entitled state, never from a query
  parameter, cookie, price list or provider redirect.
- Organisation billing authority comes from organisation membership. A platform role never grants
  `org.billing.manage`; `platform.billing.manage` only reads the console.
- Billing forms carry an organisation slug, which is a lookup key: the action re-resolves the
  organisation from the database and re-authorises before touching a record.
- Invoice and subscription ids are always filtered by owner in the same query, so a changed id
  returns "not found" rather than someone else's record.
- A payment is applied only after a server-side `verify()` call. A signed webhook is an event, not
  proof: it is stored, deduplicated on `(provider, event id)` and reconciled.
- Invalid webhook signatures answer 400 and write a rejected delivery row; nothing is granted.
- Payment secrets are read from the environment in server code only. No key reaches the browser and
  no key appears in a log line.
- Live charging is refused by code in this build, so a misconfiguration cannot move real money.

### 3c-i. Sales inbox and plan review (commercial launch milestone 2)

- `platform.sales.manage` (owner, admin) gates the inbox pages, the three server actions, the nav
  link and the assignee list. The permission is checked in the service, not in the page, so a
  crafted POST is refused exactly like a crafted GET.
- An enquiry id from the URL is only ever used inside a query scoped to that record; a missing
  record answers 404 and an unauthorised viewer gets one sentence that does not confirm existence.
- The assignee must hold `platform.sales.manage`. Assigning a member is refused, so the inbox cannot
  be used to give an ordinary account sight of a member of the public's contact details.
- Notes are staff-only and their body is never written into `audit_events`; the audit row records
  the note id and length. Reading an enquiry writes `sales.enquiry.viewed`.
- Search terms are escaped before `ILIKE`, so a submitted `%` or `_` cannot widen a query.
- `/billing/upgrade` treats `plan`, `interval` and `organisation` as lookup keys only. Price and
  every blocker come from the database, and the organisation slug is re-authorised through
  `organisationBillingScope`, so editing either cannot reach another organisation or another price.
- A blocked change is rendered without a submit path and `startCheckout` refuses it again; the
  pending-checkout guard runs before any invoice is written.
- Paid exports are refused at the route with `402` and `{ entitlement, planCode, upgradeTo }`. The
  refusal names the plan that would unlock it and nothing about the records behind it.

## 4. Input validation

- Zod schemas define every accepted shape (`opportunityInputSchema`, catalogue search parsing).
- URL search params are parsed field by field; invalid values are dropped and reported to the user
  rather than silently ignored or passed to SQL.
- SQL is always parameterised through Drizzle. The one `sql.raw` usage is in a test helper with
  static table names.
- `LIKE`/`ILIKE` patterns are escaped so `%` and `_` in a search term cannot broaden a query.
- Official links and source URLs must be `http(s)`; the database enforces the same rule.

## 5. Sessions and authentication

Implemented in milestone 2 (`src/modules/identity/session-service.ts`, `auth-service.ts`,
`src/app/actions/*`).

| Control                | Implementation                                                                                                                                                                   |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Password storage       | Argon2id (19 MiB, 2 iterations, 1 lane) via `@node-rs/argon2`; hashes are verified in unit tests to start with `$argon2id$`                                                      |
| Password policy        | Minimum 12 characters, maximum 1024, rejects obvious and repeated strings and anything containing the name or email                                                              |
| Session token          | 32 random bytes, base64url; only the SHA-256 hash is stored; comparison is constant-time                                                                                         |
| Cookie                 | `httpOnly`, `sameSite=lax`, `secure` in production, path `/`, no domain attribute                                                                                                |
| Expiry                 | 7 day idle timeout (slides on use, at most once per 10 minutes) plus a 30 day absolute cap that never extends                                                                    |
| Revocation             | Explicit row revocation on sign-out, password change, password reset, deactivation, suspension; sessions are re-checked on every request                                         |
| Enumeration resistance | Unknown address, wrong password and suspended account return one generic message; the password hash is computed even when no account exists, so timing does not reveal existence |
| Email verification     | Single-use token, 24 hour lifetime, stored as a hash, only consumed by a POST from the confirmation page                                                                         |
| Password reset         | Single-use token, 1 hour lifetime, stored as a hash; requesting a reset revokes nothing until the reset completes; completing it revokes every session                           |
| CSRF                   | Double-submit cookie + hidden field, constant-time comparison, enforced by `guardCsrf` in every mutating action                                                                  |
| Redirect safety        | Post-sign-in redirects accept only internal paths (`safeRedirectPath`), rejecting absolute and protocol-relative URLs                                                            |
| Account deactivation   | Requires the current password, revokes all sessions, and blocks sign-in (`account_inactive`)                                                                                     |

Re-authentication: changing a password requires the current password; deactivation requires the
current password; role changes require an owner session. Two-factor authentication is not
implemented and is listed as a known limitation.

## 6. Rate limiting

Implemented in `src/modules/identity/rate-limit.ts` against the `rate_limit_buckets` table. The
counter is a fixed window keyed by `rule:identifier`, and the increment plus window rollover run in
one statement, so concurrent requests cannot exceed a limit.

| Rule                    | Limit / window | Identifier    |
| ----------------------- | -------------- | ------------- |
| `auth.register`         | 5 / 15 min     | IP hash       |
| `auth.sign_in.ip`       | 20 / 15 min    | IP hash       |
| `auth.sign_in.email`    | 8 / 15 min     | email         |
| `auth.reset.request`    | 5 / 15 min     | IP hash       |
| `auth.reset.email`      | 3 / 60 min     | email         |
| `auth.reset.complete`   | 10 / 15 min    | IP hash       |
| `auth.verify_email`     | 10 / 15 min    | IP hash       |
| `org.invitation.create` | 20 / 60 min    | actor user id |
| `org.invitation.accept` | 20 / 60 min    | IP hash       |
| `auth.sensitive`        | 10 / 60 min    | user id       |

Blocked attempts return a message with the remaining wait time and never reveal whether the
account exists. IPs are salted-hashed before use as identifiers; raw addresses are not stored.

## 7. Audit logging

`src/modules/audit/audit.ts` provides `recordAuditEvent` and `sanitizeAuditMetadata`.

- Redacts keys matching `password`, `secret`, `token`, `authorization`, `apiKey`, `credential`,
  `cookie` at any depth (up to three levels).
- Truncates strings to 500 characters and arrays to 20 entries.
- Converts dates to ISO strings and drops unknown deep objects.
- Stores a salted hash of the IP address; raw IPs are not stored.

Events recorded in milestone 2: `identity.register`, `identity.sign_in`,
`identity.sign_in_failed`, `identity.sign_out`, `identity.password_reset_requested`,
`identity.password_reset_completed`, `identity.password_changed`, `identity.email_verified`,
`identity.platform_role_changed`, `identity.status_changed`, `identity.account_deactivated`,
`identity.platform_owner_bootstrapped`, `organisation.created`, `organisation.updated`,
`organisation.invitation_sent`, `organisation.invitation_accepted`,
`organisation.invitation_declined`, `organisation.invitation_revoked`,
`organisation.member_role_changed`, `organisation.member_removed`, `organisation.member_left`,
`organisation.ownership_transferred`.

Audit rows carry the actor, the organisation (where relevant), the entity and redacted metadata.
They never contain passwords, tokens, cookies or document contents.

Events recorded in milestone 3: `opportunity.created`, `opportunity.updated`,
`opportunity.submitted`, `opportunity.approved`, `opportunity.rejected`, `opportunity.verified`,
`opportunity.withdrawn`, `opportunity.expired`, `opportunity.eligibility_updated`,
`taxonomy.category_created`, `taxonomy.category_updated`, `taxonomy.funding_type_updated`.

Status: writer, redaction, and milestone-2/3 callers implemented and covered by integration tests.

## 7a. Content integrity controls (milestone 3)

Funding records are a security surface: a wrong deadline or a fabricated eligibility rule can cost a
user real money and time. The controls are therefore enforced in depth rather than in the UI alone.

- **Database constraints.** A record can only be `published` while `verified` with a
  `last_verified_at`; `published` and `rejected` require `reviewed_at`; `withdrawn` requires a reason
  and a timestamp; `expired` requires `expired_at`. See `docs/DATA_MODEL.md` §4.
- **Server-side blockers.** `publishBlockers()` re-checks the record before approval and refuses with
  a list of reasons, so a direct database edit cannot bypass the review requirement.
- **Separation of duties.** Verification and approval are explicit capabilities. A reviewer can
  reject with a required reason; an admin can create; nobody publishes by accident.
- **Revalidation on critical edits.** Changing a source fact on a published record reopens review and
  marks verification `stale` in the same transaction, so the catalogue never shows facts that changed
  after verification.
- **Provenance required.** A record without a source cannot be published. The form refuses unknown
  category, provider or source identifiers with a field error instead of leaking a foreign-key error.
- **No invented data.** Generated text (`ai_summary`) is stored separately, labelled in the
  administration view, and never satisfies verification or appears as a verified fact.
- **Wall-clock deadlines.** Provider deadlines are converted from the provider's stated IANA zone to
  UTC, so a deadline is never shifted by the server's own timezone.

## 7b. Public discovery exposure (milestone 4)

The catalogue is the only unauthenticated surface that reads opportunity data, so its rules are
narrow and enforced in one place — `publishedConditions` in `repository.ts`:

- Only `published`, `verified`, non-deleted records are readable. The database constraint
  `opportunities_published_requires_verification` makes "published but unverified" unrepresentable,
  so the code rule and the data rule cannot disagree.
- Detail pages use the same predicate. An unpublished slug returns a real 404, never a "not yet
  available" page that would confirm the record exists.
- Facet lists are built from the visible catalogue only, so a filter can never reveal the name of a
  provider, country or currency that only appears on an unpublished record.
- Search input is tokenised and re-serialised; tsquery operators, SQL wildcards and quotes are
  stripped before the term becomes a prefix query. User text is always a bound parameter.
- Query parameters are validated against a closed vocabulary. Unknown or malformed values are
  dropped and reported to the user; they never reach the database.
- Filtered and paginated views send `noindex, follow` and a canonical URL without parameters, so
  crawlers do not index thousands of near-duplicate filter permutations.
- The detail page shows provenance (source name, last verified date, official link) and states
  explicitly that CARAVAN does not submit applications or process payments.

## 8. File uploads

Implemented in milestone 8:

- Metadata only in `documents`; bytes are written to `DOCUMENT_STORAGE_DIR`, which
  `getStorageRoot` refuses to resolve inside the public web root.
- Maximum 25 MiB enforced in the database and at the upload boundary (server action body limit 26 MB).
- Allow-list of extensions, declared-type matching, and content sniffing of the first bytes before
  anything is written. HTML, SVG and JavaScript are refused because a browser would execute them.
- Storage keys are generated from the scope and a random UUID. `isValidStorageKey` rejects traversal,
  absolute paths and free-form names, so an uploaded filename never influences a path.
- Downloads are served through `/api/documents/[id]/download` after the same permission check as the
  page, with `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff` and
  `Cache-Control: private, no-store`. There is no public bucket and no unsigned URL.
- Deleting a document or an application removes the stored bytes as well as the rows.

Not implemented, and stated in the interface: **no malware scanner is configured**. Uploads are
stored unscanned and the upload form says so. `documents.status` still carries `quarantined` so a
scanner can be introduced without a schema change, but nothing sets it today. Do not describe
uploads as scanned until a scanner runs on every upload and gates downloadability.

## 8a. Commercial limits and metering

- A limit is a server-side decision. The browser renders what the server reports; no client
  component decides whether an action is inside an allowance.
- Stock limits are counted from the owning rows (`countLiveUsage`) and enforced inside the same
  transaction as the write, under a row lock on the owning user or organisation, so two concurrent
  requests cannot both take the last slot.
- Flow limits (AURIELA turns) are counters guarded in SQL (`used = used + 1 where used < limit`),
  with an idempotency key so a retried request is counted once.
- A refusal names the figure and the plan but never leaks another organisation's usage. A member's
  allowance is resolved from their own membership, not from an identifier supplied by the request.
- `GET /api/account/usage` answers `404` for an `organisationId` the caller does not belong to,
  rather than confirming the organisation exists.
- The public Contact Sales form is rate limited per IP hash (three per hour), validated, and stored
  without creating a subscription, invoice or charge. The IP is stored as a hash, never raw.
- Usage counters and enquiry rows are covered by the retention and deletion rules in section 12;
  neither contains document contents or free-form sensitive data beyond what the person typed.

## 9. Secrets and configuration

- `.env.example` documents required variables; real values live in the deployment environment.
- `.env*` files are git-ignored.
- `AURIELA_API_KEY` and any future provider key are server-side only and must never be referenced
  from a client component or returned in a response.
- Rotating a secret must not require a code change.

## 10. Logging and error handling

- Server logs contain an error name and scope, never connection strings, tokens, document contents
  or personal data.
- Client error boundaries log only the Next.js digest and show a generic message with a reference.
- The database-not-configured condition is reported to users as a configuration issue, not as an
  empty result set, and never includes the connection string.

## 11. Transport and browser hardening

Implemented in `next.config.ts` for every route:

| Header                    | Value                                                                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `X-Content-Type-Options`  | `nosniff`                                                                                                                                   |
| `X-Frame-Options`         | `DENY`                                                                                                                                      |
| `Referrer-Policy`         | `strict-origin-when-cross-origin`                                                                                                           |
| `Permissions-Policy`      | camera, microphone, geolocation disabled                                                                                                    |
| `Content-Security-Policy` | `default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, per-request nonce for scripts |

`poweredByHeader` is disabled. HSTS is expected to be terminated at the platform/edge layer.

The policy is built per request in `src/modules/security/csp.ts` and attached by `src/proxy.ts`,
which stamps the same nonce on the request and the response. `script-src` is
`'self' 'nonce-…' 'strict-dynamic'`; `'unsafe-inline'` is not accepted for scripts. Styles keep
`'unsafe-inline'` because the framework emits inline style attributes. `tests/unit/csp.test.ts`
asserts the policy never contains an inline-script allowance, and `tests/e2e/security.spec.ts`
asserts every rendered `<script>` carries the request nonce and that a form still hydrates under the
policy.

## 12. Data handling

- Public: published opportunities and reference data (countries, currencies, categories).
- Private: profiles, organisations, memberships, applications, saved opportunities, documents,
  notifications, audit events.
- Sensitive: applicant financial details, document contents, credentials, audit metadata.
- No sensitive data is rendered in the public catalogue, in URLs, or in error messages.
- Analytics (milestone 12) must be aggregate and must not expose private records.

## 13. Consent and sensitive actions

Sensitive actions require explicit user intent and, where relevant, re-authentication: publishing an
opportunity, deleting an organisation, changing roles, connecting an integration, enabling billing,
and any action AURIELA proposes to take on the user's behalf. CARAVAN never submits an application
to a funding provider automatically.

## 14. Abuse and fraud

Planned for milestone 5/9: duplicate detection on ingested opportunities, provider impersonation
checks, source reputation, and a reporting path for users. Milestone 1 establishes the provenance
fields (`source_id`, `source_verifications`) that make these possible.

## 14b. Security intelligence boundaries (OLAJI milestone 1)

- **Read access is a permission, not a role check in a page.** `platform.security.read` and
  `platform.security.manage` are granted to platform owner and admin only; `assertSecurityRead` /
  `assertSecurityManage` are called inside the module services so every entry point shares them.
- **No autonomous enforcement.** OLAJI cannot suspend, restrict, delete or notify. A restriction
  outcome requires a policy grant, named evidence and prior human review, and no shipped policy
  grants one. Account state changes stay in the identity module with their own guard and audit.
- **Evidence is minimised.** Events carry identifiers, types, small redacted metadata and a salted
  IP hash — never document contents, message text, passwords or tokens. Metadata is redacted by the
  same function the audit log uses and is bounded to 8 KiB by a database check.
- **Reported evidence cannot escalate.** Events carry `authoritative` / `derived` / `reported`; if
  every supporting record is merely reported, the outcome is capped at monitoring.
- **Retention is per category and fixed at intake.** Money and administrative evidence: two years.
  Identity and account: one year. Abuse signals: 180 days. Purging is a bounded maintenance step
  that cascades evidence links and leaves the finding's explanation intact.
- **Untrusted text stays data.** Event metadata is stored, never executed, and instruction-shaped
  strings are covered by a test that asserts they survive verbatim rather than being interpreted.
- **No AI in the loop.** No provider is called from the module; findings are deterministic, and the
  explanation is generated from counts, not from a model.

## 14b-ii. Investigation boundaries (OLAJI milestone 2)

- **One writer per case field.** `src/modules/olaji/case-workflow.ts` owns every transition; no page,
  action or future route writes `status`, `severity`, `assigned_to_user_id` or `resolution`
  directly. A transition table refuses jumps and no-ops, and each service calls
  `assertSecurityManage` itself, so a member holding a case id cannot move it.
- **The record is written with the change.** Every move appends one `security_case_activity` row and
  one `security.case.*` audit event inside the same transaction. A change with no timeline entry
  would be exactly the gap an investigation cannot afford.
- **Notes are not copied into the audit trail.** The audit event records that a note exists and how
  long it is; the text lives only on the timeline, which is readable by `platform.security.read`
  and nothing else. Notes never reach the subject or their organisation.
- **Assignment is a permission check, not a convenience.** An assignee must be an active user who
  already holds `platform.security.read`. Assigning work to someone who cannot open the case is
  refused instead of silently granting access.
- **Severity can be corrected but not erased.** A reviewer may change the level with a written
  reason; the previous and new values are recorded. Attaching a finding can raise a case and never
  lower it.
- **Refused document reads are recorded, refusals are not revealed.** The download route writes
  `document.access_denied` only when the document exists, so OLAJI can see a run of attempts
  against real ids while the response stays identical for a real and a made-up id. No filename,
  contents or owner is written.
- **Investigation is not enforcement.** No case action restricts, suspends, deletes or notifies.
  Acting on a conclusion remains an identity-module operation with its own guard and audit.

## 14a. Machine integration boundary (milestone 13)

An integration is a machine identity, and is treated as less trusted than a signed-in person.

- **No session reuse.** An integration cannot present a user cookie and cannot inherit a role. It
  authenticates with an opaque bearer token whose SHA-256 hash is stored; the plaintext exists only
  in the holder's secret manager.
- **Human execution, owner liveness.** A write executes as the approving human, through the ordinary
  service, which re-checks that human's live permissions. The principal owner must still resolve as
  an active actor at approval time (`resolveOwnerActor`), so suspending or removing the owner stops
  the integration without touching its record.
- **Allowlist, not blocklist.** `capabilities.ts` enumerates every reachable capability with its
  scope, data classification and rate limit. An unregistered capability is a 404, not a fallback.
- **No direct writes.** Every mutating capability is a proposal. The payload is canonically hashed
  and re-hashed at approval; a mismatch fails closed and audits `integration.action.tampered`.
  Approvals are single-use and expire after 72 hours.
- **AI containment.** Proposal payloads are validated against strict schemas that reject unknown
  fields; authority-bearing keys (`role`, `permission`, `status`, `approved`, `token`, `scopes`, …)
  are refused anywhere in the payload and the refusal is audited. Free text from an agent is scanned
  for instruction-shaped patterns and flagged for the reviewer. It is never executed, interpolated
  into a prompt, or used to build a query.
- **Replay and freshness.** Requests carry a timestamp inside a ±5 minute window and a single-use
  nonce per principal. Reuse is a 409 and is audited.
- **Containment controls.** Per-token revocation, principal suspension (which revokes live tokens),
  permanent principal revocation, and a platform kill switch that refuses traffic before any
  business table is read. The kill switch deletes nothing.
- **Owner-only administration.** `platform.integrations.manage` is not granted to `admin`. Minting a
  machine credential or releasing the kill switch requires the platform owner role.
- **Organisation ceiling.** A principal bound to an organisation returns 404 for any other, even when
  its owner is a member there. The binding is not a preference.
- **Honest status.** `verified` requires a recorded successful request. A stored credential is never
  rendered as a working connection.

## 14b. Hardening audit (milestone 14)

The audit walked every trust boundary rather than adding blanket middleware. Findings and fixes:

- **Client address trust.** `src/modules/identity/ip.ts` hashed the raw `X-Forwarded-For` header, so
  any caller could choose its own rate-limit and audit identity. The parser now accepts only the
  rightmost `TRUSTED_PROXY_HOPS` entries appended by proxies the deployment controls, ignores
  malformed segments, and hashes only the address. `tests/unit/client-ip.test.ts` covers spoofed
  prefixes, missing headers and IPv6 forms.
- **CSRF coverage.** Every mutating server action calls `guardCsrf` and is bound to a session. A
  static test (`tests/unit/action-csrf-coverage.test.ts`) scans `src/app/actions` and fails when an
  exported action writes without the guard, so a new action cannot silently opt out.
- **Open redirect.** Paystack checkout responses are passed to `redirect()`. The URL is now
  allowlisted against Paystack's HTTPS hosts before redirecting
  (`tests/unit/paystack-checkout-url.test.ts`), so a tampered authorization URL cannot bounce a
  signed-in user to another origin.
- **Inline scripts.** Replaced by the nonce policy described in section 11.
- **Integration boundary.** Route-level tests (`tests/integration/integration-api-routes.test.ts`)
  drive the real handlers to prove: no token is a 401 with a redacted envelope, capability scope is
  enforced, unpublished records 404 instead of leaking existence, organisation binding 404s foreign
  ids, a write without an idempotency key changes nothing, a non-JSON body is refused before
  parsing, and an unavailable database is a 503 rather than a stack trace.
- **Unbounded growth.** Expiring rows (sessions, one-time codes, replay nonces, idempotency records,
  rate-limit buckets) are now purged by a scheduled job instead of accumulating forever. See
  section 14c.

## 14c. Scheduled upkeep

`src/modules/operations/maintenance.ts` (`npm run maintenance:run -- [--dry-run] [--batch N]`) is the
single scheduled job. It expires lapsed deadlines and overdue verification dates, expires stale
integration proposals, and purges expired sessions, verification and reset codes, replay nonces,
idempotency records and rate-limit buckets.

- Bounded: each purge deletes at most `--batch` rows (default 200, maximum 1000) so a backlog clears
  over several runs without holding a long transaction over a table the request path writes to.
- Idempotent: every step is safe to repeat, and a second run with nothing due reports zeroes.
- Accountable: a completed run writes one `maintenance.completed` audit event carrying per-step
  counts. A dry run writes nothing.
- Covered by `tests/integration/maintenance.test.ts`, including the dry-run and batch-size paths.

## 14c-ii. Outbound notification boundaries (OLAJI milestone 5)

Sending a security alert outside the application introduces four new risks: a credential in the
database, a forged "delivered", a message that leaks investigation detail, and a destination that
belongs to someone else. Each has a structural answer.

- **Credentials never enter the database.** `security_channels` stores the provider name and a
  sender identity only. Adapters read keys from `process.env` at send time. A database dump cannot be
  turned into a working sender, and rotating a key needs no migration.
- **A forged receipt cannot mark anything delivered.** The webhook reads the raw body, verifies the
  signature before parsing (`svix-id.svix-timestamp.body` for Resend, `v1=<hex>` over the body for
  PagerDuty), rejects a stale timestamp outside five minutes, and answers non-2xx on any failure. A
  provider with no signature scheme (Africa's Talking) is not accepted at all — there is no unsigned
  branch to abuse. Bodies are capped at 200 kB and the endpoint reveals nothing about which secrets
  are configured.
- **A message cannot carry private investigation content.** `buildAlertMessage` is given the alert
  reference, priority, level, category, time and a console link — never the finding, the evidence,
  the notes or the subject. A unit test asserts the built text contains no explanation, no IP
  address and no `@`. The link requires a session and the security read permission, so a forwarded
  message grants nothing.
- **A destination belongs to exactly one person.** Destinations are keyed on `(user_id, channel)` and
  read only for the caller; the test delivery picks the destination server-side, so a form cannot be
  pointed at somebody else's address. A destination is inert until a code sent to it is confirmed:
  HMAC of the code with the deployment pepper, 15-minute expiry, five attempts, value masked on
  every read, verification cleared when the value changes.
- **The roster cannot widen access.** Only active `owner`/`admin` accounts with a confirmed
  destination can be on call, checked server-side in `setOnCallEntry`. An ordinary member cannot be
  added even if a form is tampered with.
- **Outbound hosts are operator-controlled.** Provider base URLs come from environment variables,
  never from a request, so there is no SSRF surface reachable by a user; a test that needs a fake
  provider passes an explicit base URL through the adapter constructor.
- **A send cannot be claimed without a provider.** Only a channel in `verified` status sends. An
  unverified, disabled, unconfigured or failing channel produces a `skipped` row with the reason, and
  the console shows that reason. `accepted` and `delivered` are distinct states, and only a verified
  receipt sets `delivered`.
- **Rate of outbound traffic is bounded by construction.** At most four channels per alert, at most
  ten recipients per channel, one row per alert/channel/generation/recipient, five attempts with a
  fixed backoff, and a five-minute claim timeout. Acknowledging or resolving cancels what has not
  gone out.

## 14d. Release audit findings (milestone 15)

- `/api/health` is the one deliberately unauthenticated JSON endpoint outside the public catalogue.
  It answers with process and database state only — no host, build id, version, credential or table
  name — and returns 503 when a configured database stops answering so a load balancer can stop
  routing to it. An unconfigured database returns 200 with `unconfigured`, because that is a real
  supported state, not a fault. `tests/e2e/security.spec.ts` asserts the shape and that none of
  `password`, `postgres://`, `secret` or `token` appear in the body.
- Absolute links (verification, reset, invitation, payment return) now come from one helper,
  `src/lib/app-url.ts`. The previous billing path read a second variable, `APP_URL`, which no
  deployment sets: a payer would have been returned to `localhost` after checkout.
  `tests/unit/app-url.test.ts` fails if a second variable name reappears anywhere in `src/`.
- Anonymous probes against the production build (recorded in
  [RELEASE_READINESS.md](RELEASE_READINESS.md)): every `/admin`, `/provider`, `/workspace`,
  `/matches`, `/billing` and `/notifications` route redirects to sign-in; `/api/v1/*` returns 401
  for both a missing and a forged token; the payment webhook returns 503 `not_configured` while no
  provider is configured, so it accepts nothing at all.
- Accepted residual risk: four moderate `npm audit` advisories, all dev-only, all from
  `esbuild ≤ 0.24.2` reached through `drizzle-kit`. The advisory concerns a local dev server being
  reachable from a website; it is not in the production dependency tree (`npm audit --omit=dev`
  reports zero). Downgrading `drizzle-kit` would break migration generation, so this waits for an
  upstream release.

## 14e. Organisation console boundaries (OLAJI milestone 8)

- Two permissions, both tenant-scoped: `org.security.read` (owner, admin, member) and
  `org.security.manage` (owner, admin). A platform role grants neither; `reviewer` holds neither.
  The services check the actor's database-loaded membership, so a hidden link is never the control.
- The refusal is one sentence for "not a member" and "no such organisation", so the response cannot
  be used to enumerate organisations. `tests/unit/organisation-security.test.ts` asserts the two
  messages are identical and contain no word like "exist".
- Every read filters on the organisation id in SQL. No tenant function accepts a finding, case,
  alert or event id, so an identifier cannot be swapped for another tenant's row (IDOR). The only
  accepted id — the organisation — is re-checked before the query.
- A case is exposed only when every finding on it names this organisation and no other subject.
  A shared case is a platform investigation: its reference, title, resolution and deadlines are
  withheld, and the tenant's finding says it belongs to a wider investigation.
- Preferences narrow what a member sees and cannot disable a platform control: the table has no
  threshold, retention, channel or detection column, and `contact_user_id` must be an active member
  of this organisation, verified before the write.
- A change is audited with the previous and next values. Notifications are in-app only and carry no
  finding text. The export is aggregates, escaped for spreadsheet formulas, `no-store`, and audited.
- Residual risk: an organisation's contact may forward an in-app notification screenshot. The
  notification names the organisation and links to a session-guarded page; the link itself grants
  nothing, and the notification body contains no finding detail.

## 15. Open security decisions

- Identity provider and password policy for milestone 2.
- Object storage provider and malware scanning service for milestone 8.
- Retention and deletion periods for documents and audit events.
- CSP report-only monitoring window before enforcing `report-uri` collection.
- Penetration test scope before launch (milestone 15) — an independent test has **not** been run;
  this milestone's evidence is internal audit and probing only.
