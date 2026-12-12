# CARAVAN — Data Model

Source of truth: `src/server/db/schema/*.ts`. Migrations: `drizzle/`. The model has 33 tables after
milestone 7 — enough to support discovery, verification, authentication, organisations, workspace,
matching and administration without speculative tables for features that do not exist yet.

## 1. Relationship overview

```mermaid
erDiagram
  REGIONS ||--o{ COUNTRIES : contains
  CURRENCIES ||--o{ COUNTRIES : used_by
  USERS ||--o{ SESSIONS : authenticates
  USERS ||--o{ EMAIL_VERIFICATION_TOKENS : proves
  USERS ||--o{ PASSWORD_RESET_TOKENS : resets
  ORGANISATIONS ||--o{ ORGANISATION_INVITATIONS : invites
  USERS ||--o{ ORGANISATION_MEMBERS : joins
  ORGANISATIONS ||--o{ ORGANISATION_MEMBERS : has
  ORGANISATIONS }o--|| COUNTRIES : located_in
  OPPORTUNITY_CATEGORIES ||--o{ OPPORTUNITIES : classifies
  FUNDING_PROVIDERS ||--o{ OPPORTUNITY_SOURCES : publishes
  FUNDING_PROVIDERS ||--o{ OPPORTUNITIES : offers
  OPPORTUNITY_SOURCES ||--o{ OPPORTUNITIES : provenance
  OPPORTUNITIES ||--o{ ELIGIBILITY_REQUIREMENTS : requires
  OPPORTUNITIES ||--o{ SOURCE_VERIFICATIONS : audited_by
  USERS ||--o{ SAVED_OPPORTUNITIES : saves
  OPPORTUNITIES ||--o{ SAVED_OPPORTUNITIES : saved_as
  USERS ||--o{ APPLICATIONS : submits
  ORGANISATIONS ||--o{ APPLICATIONS : owns
  OPPORTUNITIES ||--o{ APPLICATIONS : targeted_by
  APPLICATIONS ||--o{ DOCUMENTS : attaches
  USERS ||--o{ DOCUMENTS : owns
  USERS ||--o{ NOTIFICATIONS : receives
  USERS ||--o{ AUDIT_EVENTS : acts
  ORGANISATIONS ||--o{ AUDIT_EVENTS : scoped_to
  SUBSCRIPTION_PLANS }o--|| CURRENCIES : priced_in
```

## 2. Reference data

| Table                      | Purpose                                                                            | Notes                                                                                                                |
| -------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `regions`                  | Macro regions (Africa, Americas, Asia, Europe, Oceania)                            | `code` is the primary key                                                                                            |
| `currencies`               | ISO 4217 currencies with symbol and minor units                                    | `JPY` and `XOF` use 0 minor units                                                                                    |
| `countries`                | ISO 3166-1 alpha-2 countries                                                       | `region_code`, `currency_code`, `is_launch_market`; code must be uppercase                                           |
| `opportunity_categories`   | Thematic taxonomy, optionally hierarchical                                         | Slug format enforced; `parent_id` self-reference; parent must not be self or a descendant                            |
| `funding_type_definitions` | Operator-managed label, description and availability for each `funding_type` value | One row per enum value, seeded from `labels.ts`; `is_active` hides a type from new records without rewriting history |
| `subscription_plans`       | Commercial plan definitions                                                        | Seeded active with integer minor-unit prices; `custom` is quoted (null price)                                        |

## 3. Identity and organisations

| Table                  | Purpose                            | Key rules                                                                                                        |
| ---------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `users`                | Accounts                           | Unique case-insensitive email; `platform_role` (`member`, `reviewer`, `admin`, `owner`); soft delete             |
| `organisations`        | Applicant or partner organisations | Unique slug; organisation type; country; `verified_at` only after evidence review                                |
| `organisation_members` | Membership and organisation role   | Unique `(organisation_id, user_id)`; `active` requires `joined_at`; roles `owner`, `admin`, `reviewer`, `member` |

Organisation membership is the only source of organisation authority. A platform role never grants
organisation-scope permission (see `src/modules/identity/permissions.ts`).

Authentication tables (milestone 2):

| Table                       | Purpose                                     | Key rules                                                                                                                                                                                         |
| --------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sessions`                  | Server-side session records                 | Stores only the SHA-256 hash of the cookie token; `idle_expires_at` slides, `absolute_expires_at` never extends; `revoked_at`/`revoked_reason` for audit-friendly revocation                      |
| `email_verification_tokens` | Single-use address confirmation             | Token hash only; 24 hour lifetime; `consumed_at` set on use; cascades with the user                                                                                                               |
| `password_reset_tokens`     | Single-use password recovery                | Token hash only; 1 hour lifetime; `consumed_at` set on use; all sessions are revoked when one is consumed                                                                                         |
| `organisation_invitations`  | Pending invitations to join an organisation | Bound to a normalised email address; role is restricted to `member`/`reviewer`/`admin`; single pending invitation per address enforced by a partial unique index; `expires_at` defaults to 7 days |
| `rate_limit_buckets`        | Fixed-window counters for abuse limits      | Primary key `key` (`rule:identifier`); rows are prunable once `window_ends_at` has passed                                                                                                         |
| `dev_email_outbox`          | Development/test stand-in for email         | Stores verification, reset and invitation bodies so tests can read one-time links; only written when `ALLOW_EMAIL_OUTBOX=true`; never used in production                                          |

Invitation lifecycle: `pending` becomes `accepted`, `declined`, `revoked` or `expired`. Only an
accepted invitation creates an `organisation_members` row, and it does so in the same transaction
that marks the invitation accepted.

## 4. Funding and provenance

| Table                      | Purpose                          | Key rules                                                                                                      |
| -------------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `funding_providers`        | Institutions that fund           | Unique slug; provider type; optional country                                                                   |
| `opportunity_sources`      | Where an opportunity was found   | URL required and must be http(s); source kind records how it was obtained                                      |
| `opportunities`            | The funding record               | See constraints below                                                                                          |
| `opportunity_revisions`    | Append-only change history       | One row per lifecycle step or edit; actor, status transition, changed fields, JSON snapshot, note              |
| `eligibility_requirements` | Structured requirements          | `kind`, mandatory flag, exclusion flag, JSON `structured` value, ordering; cascade delete with the opportunity |
| `source_verifications`     | Append-only verification history | Method, result, reviewer, evidence URL, timestamp                                                              |

`opportunity_revisions` is the audit trail applicants and reviewers can read. `audit_events` stays
the platform-level record for security review; both are written in the same request.

### Opportunity fields

Identity (`id`, `slug`, `title`, `summary`, `description`), classification (`funding_type`,
`funding_model`, `category_id`, `provider_id`, `source_id`), money (`currency_code`,
`amount_min`, `amount_max`, `amount_fixed`, `amount_is_estimate`, `funding_certainty`,
`equity_percent`, `loan_interest_rate_percent`, `loan_repayment_terms`, `disbursement_schedule`,
`programme_budget_amount`, `programme_budget_currency_code`, `awards_available`,
`funding_duration_months`), geography (`geographic_scope`, `country_code`, `region_code`),
applicants (`applicant_types` array, `eligibility_summary`), timing (`opens_at`, `closes_at`,
`deadline_timezone`), provenance (`official_url`, `source_id`), governance (`verification_status`,
`publication_status`, `last_verified_at`, `verified_by_user_id`, `verification_notes`,
`data_confidence`, `published_at`, `submitted_at`, `reviewed_at`, `reviewed_by_user_id`,
`review_notes`, `withdrawn_at`, `withdrawn_reason`, `expired_at`), intelligence (`ai_summary`,
`ai_summary_generated_at`), lifecycle (`created_by_user_id`, `created_at`, `updated_at`,
`deleted_at`).

`funding_model` records how money is provided (non-repayable, repayable, equity, guarantee, prize,
subsidy, in-kind, mixed) and is nullable because many providers do not state it. `funding_certainty`
separates a confirmed figure from an estimate so the catalogue never presents a guess as fact.
`deadline_timezone` is the IANA zone the provider states; timestamps stay UTC.

`ai_summary` is generated text. It is never a source of truth, never satisfies verification, and is
never published on its own.

### Opportunity constraints enforced by the database

| Constraint                                                  | Rule                                                                                     |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `opportunities_slug_format`                                 | Lowercase alphanumeric with single hyphens                                               |
| `opportunities_amount_range`                                | `amount_max >= amount_min` when both present                                             |
| `opportunities_amounts_non_negative`                        | Range amounts cannot be negative                                                         |
| `opportunities_amounts_positive`                            | A fixed award amount must be greater than zero                                           |
| `opportunities_fixed_amount_excludes_range`                 | A fixed amount and a range are mutually exclusive                                        |
| `opportunities_amount_requires_currency`                    | An amount without a currency is rejected                                                 |
| `opportunities_programme_budget_requires_currency`          | A programme budget needs a currency and cannot be negative                               |
| `opportunities_equity_percent_range`                        | Equity is between 0 and 100                                                              |
| `opportunities_interest_rate_range`                         | Interest is between 0 and 100                                                            |
| `opportunities_awards_available_non_negative`               | Award counts cannot be negative                                                          |
| `opportunities_funding_duration_positive`                   | Duration must be greater than zero                                                       |
| `opportunities_dates_ordered`                               | `closes_at > opens_at` when both present                                                 |
| `opportunities_deadline_timezone_present`                   | A timezone value is between 3 and 64 characters                                          |
| `opportunities_official_url_scheme`                         | Official URL must be http(s)                                                             |
| `opportunities_published_requires_verification`             | A record can only be `published` when it is `verified` **and** `last_verified_at` is set |
| `opportunities_reviewed_requires_reviewer`                  | `published` and `rejected` records carry `reviewed_at`                                   |
| `opportunities_withdrawn_requires_reason`                   | A withdrawn record carries a reason and a timestamp                                      |
| `opportunities_expired_requires_timestamp`                  | An expired record carries `expired_at`                                                   |
| `eligibility_requirements_not_both_mandatory_and_exclusion` | A rule is either required or an exclusion, never both                                    |

Together those constraints are the governance guarantee: no application bug, migration or script can
publish an unverified opportunity, publish without recording a review, or withdraw without a stated
reason.

### Search and catalogue indexes (milestone 4)

`search_vector` is a stored generated `tsvector` built from the record itself:

| Weight | Source columns        |
| ------ | --------------------- |
| A      | `title`, `summary`    |
| B      | `description`         |
| C      | `eligibility_summary` |

Because it is generated, it can never drift from the text it indexes and no application code has to
remember to update it. A GIN index (`opportunities_search_idx`) serves full-text search, and the
catalogue also carries btree indexes on `category_id`, `provider_id`, `region_code`, `currency_code`
and `funding_model` so facet filters stay index-backed.

Three partial indexes cover the default catalogue orders for published rows only:

| Index                               | Definition                                                       |
| ----------------------------------- | ---------------------------------------------------------------- |
| `opportunities_public_deadline_idx` | `closes_at` where published and not deleted                      |
| `opportunities_public_newest_idx`   | `published_at desc nulls last` where published and not deleted   |
| `opportunities_public_award_idx`    | `coalesce(amount_fixed, amount_max, amount_min) desc nulls last` |

The award index is an expression index on the same `coalesce` the repository uses, so "highest
award" reads the index instead of sorting the whole table (measured: 13.1 ms → 0.04 ms at 20,000
rows).

Plus the existing GIN index on `applicant_types` for array-overlap filtering and the publication
status/soft-delete index.

### Eligibility model

`eligibility_requirements` stores one rule per row with three layers:

| Layer       | Column        | Purpose                                                                                    |
| ----------- | ------------- | ------------------------------------------------------------------------------------------ |
| Category    | `kind`        | What the rule is about: geography, business stage, sector, revenue, co-funding, documents… |
| Statement   | `label`       | The rule exactly as the provider states it, in their words where possible                  |
| Explanation | `description` | A plain-language explanation for applicants                                                |

A rule is either required (`is_mandatory`) or an exclusion (`is_exclusion`) — the database refuses
both. Exclusions disqualify a matching applicant even when every other rule is satisfied.

`structured` holds machine-readable values for the matching engine (milestone 7), for example
`{"countryCodes":["NG"]}` or `{"stages":["seed","early_growth"]}`. It is validated against a closed
vocabulary of keys, so a typo cannot silently create a rule that never matches. When the structured
value is absent the engine must fall back to asking the applicant, never to assuming they qualify.

### Applicant profiles and evaluations (milestone 7)

| Table                     | Purpose                                                 | Key rules                                                                                                                                                                                                   |
| ------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `applicant_profiles`      | What an applicant states about themselves               | Unique per scope: `unique (user_id) where organisation_id is null`, `unique (organisation_id) where organisation_id is not null`. Every field is optional; a missing field is "not stated", never a failure |
| `eligibility_evaluations` | A stored comparison of one profile with one opportunity | Unique per `(profile_id, opportunity_id)`; verdicts, counts, outcome and score are recalculated on save; deleting the profile cascades                                                                      |

`applicant_profiles` keeps the applicant's own statements separate from the record's statements:
the record lives in `opportunities` + `eligibility_requirements`, the applicant's facts live here,
and `eligibility_evaluations` stores only the comparison between the two. No applicant fact is ever
copied into an opportunity row, and no evaluation is written on a page render — only when the
applicant saves the match or asks AURIELA to explain it. See `docs/ELIGIBILITY.md`.

## 5. Workspace

| Table                         | Purpose                                     | Key rules                                                                                                                                                |
| ----------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `saved_opportunities`         | Private shortlist                           | Unique per `(user_id, opportunity_id)`; optional organisation context                                                                                    |
| `applications`                | The applicant's record of pursuing a record | Exactly one scope (`applicant_user_id` or `organisation_id`); one active application per scope and opportunity; `opportunity_id` is `ON DELETE RESTRICT` |
| `application_checklist_items` | One task or requirement on an application   | Records its `source` and, for provider requirements, the `source_fingerprint`; unique per `(application_id, requirement_id)`                             |
| `documents`                   | Document metadata                           | Max 25 MiB per file, positive size, unique storage key; bytes live outside the database; optional application link and `supersedes_id` version chain     |
| `notifications`               | In-app notification records                 | Per-user index on read state. No sender is wired up yet                                                                                                  |
| `audit_events`                | Append-only audit trail                     | Actor type, action, entity, organisation, redacted metadata, salted IP hash                                                                              |

`applications.status` groups into internal preparation (`draft`, `preparing`, `ready_for_review`),
recorded outcomes (`submitted`, `under_review`, `shortlisted`, `awarded`, `rejected`) and inactive
(`withdrawn`, `archived`). Check constraints enforce the two invariants that matter: a recorded
outcome other than a withdrawal or archive requires `submitted_at`, and `archived` requires
`archived_at`. Both compare `status::text`, because the migrator runs pending migrations in one
transaction and PostgreSQL cannot use a value added to an enum in that same transaction.

The partial unique indexes on `applications` filter on `archived_at is null` rather than
`status <> 'archived'` for the same reason, and because the two are equivalent: `archived_at` is
written exactly when the status becomes `archived`.

## 5a. Provider and partner records (milestone 10)

| Table                          | Purpose                                    | Key rules                                                                                                                                                                                             |
| ------------------------------ | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `provider_accounts`            | One provider claim per organisation        | Unique per `organisation_id`; status (`unverified`, `pending_review`, `verified`, `rejected`, `suspended`, `expired`); evidence and note length caps; a verified row records who verified it and when |
| `provider_verification_events` | Append-only history of claim decisions     | Every approve/reject/suspend/reinstate/revoke writes one row; the previous verification stays readable                                                                                                |
| `provider_decisions`           | A provider's decision on one application   | `released_at` is null until the provider chooses to share it; `decided_by_user_id` is required                                                                                                        |
| `provider_messages`            | Provider messages and internal notes       | `visibility` is `shared` or `internal`; `parent_id` links a reply to the request it answers                                                                                                           |
| `provider_reviewers`           | Per-application reviewer assignment        | One active assignment per `(application_id, user_id)`                                                                                                                                                 |
| `partner_access_grants`        | One record shared read-only with a partner | `scope` is `opportunity` or `application` with exactly one matching target id; `revoked_at` ends access; optional `expires_at`                                                                        |

`provider_accounts` is never a second identity: the organisation's membership and role matrix decides
who may act. A decision's `released_at` — not its existence — decides whether an applicant can see it.

## 5b. Billing records (milestone 11)

| Table                    | Purpose                         | Key rules                                                                                      |
| ------------------------ | ------------------------------- | ---------------------------------------------------------------------------------------------- |
| `subscriptions`          | One paid plan for a user or org | `scope` is `user` or `organisation`; a check constraint requires exactly the matching owner id |
| `invoices`               | What CARAVAN asked to be paid   | Unique number; integer minor-unit totals; `open` grants nothing                                |
| `invoice_line_items`     | Invoice breakdown               | Amounts are integers; `quantity × unit_amount` must equal `amount`                             |
| `payment_attempts`       | What was asked of the provider  | One row per attempt; provider reference unique per provider                                    |
| `payment_transactions`   | What the provider confirmed     | Written only after server-side verification; one per provider transaction id                   |
| `payment_webhook_events` | Raw provider deliveries         | Unique `(provider, provider_event_id)` makes a retry a duplicate, not a second payment         |

A subscription belongs to exactly one scope. Organisation subscriptions never grant personal
entitlements and personal subscriptions never grant organisation entitlements. Invoices are visible
to the paying user or to members of the paying organisation with `org.billing.read`; everyone else
gets a 404.

### Allowances, usage and enquiries (commercial launch)

| Table                   | Purpose                                             | Key rules                                                                                                                                                         |
| ----------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `usage_counters`        | A consumed count per owner, metric and period       | Unique `(subject_type, subject_id, metric, period_start)`; the ceiling is enforced by the guarded `UPDATE`, and `limit_snapshot` records what was enforced        |
| `usage_events`          | One row per consumed unit, with its idempotency key | Unique `idempotency_key`; releasing a unit deletes the row and decrements the counter                                                                             |
| `sales_enquiries`       | A public Contact Sales request                      | Validated and rate limited before insert; creates no subscription, invoice or charge. `assigned_to_user_id` must name a user who holds `platform.sales.manage`    |
| `sales_enquiry_events`  | Append-only history of one enquiry                  | `created`, `assigned`, `unassigned`, `status_changed`, `note_added`; a `status_changed` row must carry both statuses (check constraint); never updated or deleted |
| `sales_enquiry_notes`   | Staff-only internal notes                           | 1–4,000 characters (check constraint); the body is not copied into `audit_events`                                                                                 |
| `usage_period_archives` | A closed usage period, with its reconciliation      | Unique `(subject_type, subject_id, metric, period_start)`; `reconciled` is false when the counter disagreed with the event log                                    |

Stocks (`saved_opportunities`, `active_applications`, `organisation_seats`) are not stored in these
tables: they are counted live from the records themselves, so a counter can never disagree with the
data a person sees. `usage_counters` exists for flows such as AURIELA turns, where the thing being
measured leaves no row to count. `subscription_plans.limits` holds the published ceilings; the
counter stores the `limit_snapshot` it was last enforced against, so a mid-period plan change does
not rewrite history.

## 5c. Machine integration records (milestone 13)

| Table                          | Purpose                                                                                                        | Owner rule                                                   |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `integration_clients`          | A machine identity: owner user, optional organisation ceiling, scopes, lifecycle status                        | Platform owner only (`platform.integrations.manage`)         |
| `integration_tokens`           | SHA-256 hash, unique prefix, scopes, expiry, revocation, rotation lineage                                      | Same as its principal                                        |
| `integration_controls`         | Single row (`id = 'platform'`) holding the kill switch and its reason                                          | Same; release requires the same permission                   |
| `integration_nonces`           | Single-use nonce per principal with a bounded TTL                                                              | Written by the auth layer; never read by any UI              |
| `integration_idempotency`      | Stored outcome per `(client, key)`, 24 hours                                                                   | Written by the request layer                                 |
| `integration_proposed_actions` | A change awaiting human decision: capability, target, payload, canonical hash, justification, status, decision | Platform owner decides; executed as the **approver's** actor |

Notes that the schema enforces rather than documents:

- `target_id` is null exactly when the action creates a record
  (`integration_proposed_actions_target_matches_capability`). A creation can never pretend to target
  an existing row, and an update can never omit its target.
- `payload_hash` must be 64 characters, so a row cannot be inserted with an unhashed payload.
- A decided status must carry `decided_at` and an actor; `pending` and `expired` may not.
- Revoked principals must carry `revoked_at`; the record cannot be resurrected by a status update
  alone.
- `audit_events.actor_integration_id` is a nullable FK, so an integration-attributed event survives
  the principal's deletion as history while remaining attributable.

## 6. Ownership and access rules

| Record                        | Owner                                                  | Who may read                                                                                             | Who may write                                                                                         |
| ----------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `users`                       | The user                                               | The user; platform admins for support actions                                                            | The user (profile); platform admins (status/role)                                                     |
| `organisations`               | The organisation                                       | Active members; platform admins                                                                          | Organisation owner/admin; platform admins                                                             |
| `organisation_members`        | The organisation                                       | Active members; the member themselves                                                                    | Organisation owner/admin                                                                              |
| `organisation_invitations`    | The organisation                                       | Organisation owner/admin; the invited address can read its own invitation                                | Organisation owner/admin; the invited user may accept/decline their own invitation                    |
| `sessions`                    | The user                                               | The user (own sessions only); never exposed to other users                                               | Revoked by the user or by identity services on password change/reset/deactivation                     |
| `dev_email_outbox`            | The environment                                        | Nobody in production (only written when explicitly enabled for development/tests)                        | The email module only                                                                                 |
| `saved_opportunities`         | The user                                               | The user only                                                                                            | The user only                                                                                         |
| `applicant_profiles`          | The user (personal) or the organisation (organisation) | Personal profile: the user only. Organisation profile: active members; platform admins for support       | Personal profile: the user only. Organisation profile: roles with `org.update`                        |
| `eligibility_evaluations`     | The profile owner                                      | Same readers as the profile it belongs to                                                                | Written by the profile owner's save/explain actions only                                              |
| `applications`                | The applicant user and/or organisation                 | Applicant; organisation members holding `org.applications.manage`                                        | Applicant; organisation roles with `org.applications.manage`                                          |
| `application_checklist_items` | The application it belongs to                          | Anyone who may read the application                                                                      | Anyone who may update the application                                                                 |
| `documents`                   | Uploader / organisation / application                  | Owner; organisation roles with `org.applications.read`; application readers                              | Owner; organisation roles with `org.applications.manage`                                              |
| `notifications`               | The user                                               | The user only                                                                                            | System services                                                                                       |
| `opportunities`               | The platform                                           | Everyone once published and verified; staff before that. The owning provider also reads its own drafts   | Reviewers and admins per permission matrix; the owning provider edits its own record                  |
| `provider_accounts`           | The provider organisation                              | Provider members with `provider.read`; platform roles with `platform.providers.verify`                   | Organisation roles with `provider.verification.submit` (claim); platform verification only (decision) |
| `provider_decisions`          | The provider organisation                              | Provider roles with `provider.applications.review`; the applicant once `released_at` is set              | Organisation roles with `provider.decisions.record`                                                   |
| `provider_messages`           | The provider organisation and the applicant            | `shared` messages: the applicant and provider reviewers. `internal` messages: provider reviewers only    | Provider roles with `provider.messages.send`; the applicant replies to a request only                 |
| `provider_reviewers`          | The provider organisation                              | Provider reviewers and decision-makers                                                                   | Organisation roles with `provider.decisions.record`                                                   |
| `partner_access_grants`       | The granting organisation                              | The grantee organisation's members with `partner.read`                                                   | The granting organisation's owner/admin, or the programme owner for its applications                  |
| `audit_events`                | The platform                                           | Platform roles with `platform.audit.read`; organisation roles with `org.audit.read` for their own events | Append-only through the audit module                                                                  |

Public pages read only published, verified, non-deleted opportunities and the public reference data
(countries, currencies, categories).

## 7. Deletion and retention

- Users, organisations, opportunities, applications and documents use `deleted_at` soft deletion so
  history and audit links survive.
- Deleting a user cascades to their memberships, sessions, verification tokens, password reset
  tokens, invitations they sent, saved opportunities, applications, documents and notifications.
- Deleting an organisation cascades to its memberships, applications and documents; organisation
  references on audit events become `NULL` so the trail is preserved.
- An opportunity with applications cannot be hard-deleted (`ON DELETE RESTRICT`); archive it instead.
- Verification history is append-only and is never updated in place.
- Retention periods for rejected applications, uploaded documents and audit events are a legal and
  product decision, still open (see `PRODUCT_REQUIREMENTS.md` §10). Until decided, nothing is
  purged automatically.
- Session rows are kept after revocation (with `revoked_at`) so support can explain access history;
  expired rows may be pruned. `rate_limit_buckets` and `dev_email_outbox` are operational data and
  can be cleared at any time.
- `dev_email_outbox` stores one-time links, so it is excluded from production by configuration and
  must be truncated before any environment is handed to real users.

## 8. Opportunity lifecycle

`publication_status` is the only field that decides whether a record is public.

| From                                    | Action   | To          | Who                                                                       |
| --------------------------------------- | -------- | ----------- | ------------------------------------------------------------------------- |
| `draft`                                 | submit   | `in_review` | Staff with `platform.opportunities.update`                                |
| `in_review`                             | approve  | `published` | Staff with `platform.opportunities.approve`, only when blockers are clear |
| `in_review`                             | reject   | `rejected`  | Reviewers; a reason is required                                           |
| `published`                             | withdraw | `withdrawn` | Staff with `platform.opportunities.moderate`; a reason is required        |
| `published`                             | expire   | `expired`   | The expiry sweep once `closes_at` has passed                              |
| `rejected`                              | submit   | `in_review` | Staff, after fixing the record                                            |
| `withdrawn`                             | submit   | `in_review` | Staff, after fixing the record                                            |
| `expired`                               | submit   | `in_review` | Staff, after extending the deadline                                       |
| any of `draft`, `in_review`, `rejected` | archive  | `archived`  | Staff with `platform.opportunities.update`                                |

Publication blockers are computed, never assumed: a summary of at least 20 characters, a verified
source, a source record, at least one applicant type or eligibility requirement, a deadline that has
not passed, a currency whenever an amount is recorded, and a fixed amount that is not combined with a
range.

Editing a published record that touches a critical field (title, funding type, amounts, currency,
geography, deadlines, official URL, provider or source) returns it to `in_review` and marks
verification `stale`. Non-critical edits such as the summary keep it live but are still recorded in
`opportunity_revisions`.

## 8a. Security intelligence tables (OLAJI milestone 1)

`security_events` is an append-only observation record: one row per event, unique `event_key`,
bounded JSONB `metadata`, a category-derived `retain_until`, and a trust classification. It never
stores document contents, message text or credentials.

`security_event_processing` holds the queue state for each event (`pending`/`processed`/`failed`,
attempts, redacted error). A failed event keeps its record so it can be retried rather than lost.

`security_policies` stores versioned policy definitions, unique on `(key, version)`, so a finding's
policy reference always resolves. `may_restrict` is false for every shipped policy.

`risk_findings` describes observations, not people: signal type, risk level, severity (1–5) and
confidence (0–100) as separate columns, a required explanation, the subject, the policy version that
produced it, and the human review decision. Unique `finding_key` makes re-evaluation idempotent.

`risk_finding_evidence` joins a finding to the events behind it, unique on `(finding_id, event_id)`.
Deleting an event cascades the link away; the finding survives with its explanation.

`risk_findings` carries at most one subject: a `num_nonnulls(subject_user_id, subject_organisation_id,
subject_integration_id) <= 1` check stops a finding from applying one review decision to a person and
an organisation the evidence never joined.

`security_cases` groups findings under one enquiry with a unique `OLAJI-######` reference, an
assignee, and a `resolution` required by any closing status. Checks keep `closed_at` and
`assigned_at` consistent with their flags, so a closed case always says why and an assigned case
always says when.

`security_case_activity` is the append-only investigation timeline: `opened`, `note`,
`status_change`, `assignment`, `severity_change`, `finding_linked`, `finding_unlinked`, `resolution`.
Each row names the actor, the previous and new status where relevant, a bounded note and a bounded
metadata blob. It cascades away only with its case.

Ownership and deletion: security rows belong to the platform, not to a user or organisation. They
are never exposed through a user-facing API, and they are deleted only by retention purge (events)
or never (findings, cases and their timelines, which are the decision record). `organisation_id` on an event scopes
it to a tenant for later organisation-level reporting but does not grant that tenant access today.

## 8b. Notification channel tables (OLAJI milestone 5)

`security_channels` is one row per channel (`in_app`, `email`, `sms`, `pager`, `push`): whether an
operator has it on, the adapter name, an optional sender identity, a required reason for the last
change, and the last verification and delivery outcome. It stores **no credentials** — a key in this
table would turn a database dump into a working sender. Checks bound the reason length, the sender
length and the provider name format.

`security_destinations` is one row per person per channel, unique on `(user_id, channel)`. It holds
the normalised address, number or routing key, a `verified_at`, and a confirmation code as an HMAC
with a bounded attempt counter and an expiry. The value is masked on every read; the code never
leaves the server. Deleting the user cascades the row away.

`security_deliveries` is one row per alert × channel × generation × recipient, unique on
`idempotency_key` (`alert:<id>:<channel>:<generation>:<recipient>` or `test:<channel>:<user>:<nonce>`).
It records state, attempts, the next attempt, the provider message id, the last error, an outcome
note for skips and cancellations, and the accepted/delivered/dead timestamps. `alert_id` is null only
for a test delivery, enforced by a check. `destination` is a snapshot, so history stays readable
after a destination changes. Deleting an alert cascades its deliveries away.

`security_delivery_receipts` stores only callbacks that passed signature verification, unique on
`(channel, provider_event_id)` so a replay is a no-op, with the provider's raw status and a digest of
the signed body. A receipt may point at a delivery or at nothing (an unmatched event is kept for
reconciliation).

`security_on_call_entries` is the roster, unique on `(user_id, channel)`, with a `position` (1–20,
checked) that is an order rather than a slot, an `active` flag and the person who last changed it.

Retention: deliveries and receipts are operational history and are purged by
`security.deliveries_purged` after 180 days. Channel settings, destinations and the roster persist
until changed, because they describe the current configuration rather than an event.

## 8c. Organisation security preferences (OLAJI milestone 8)

`organisation_security_settings` is one row per organisation, keyed on `organisation_id` (primary
key, cascade on delete). It exists so a tenant can choose who hears about its own security record and
how much of it an ordinary member sees — not so it can change a platform control.

| Column                | Type        | Rule                                                                                                                                                                                                        |
| --------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `organisation_id`     | uuid        | Primary key; references `organisations`, cascade on delete.                                                                                                                                                 |
| `contact_user_id`     | uuid, null  | References `users`, set null on delete. Must be an **active member of this organisation**, checked by `settings.ts` before the write, not by a constraint (membership can change after the row is written). |
| `notify_new_findings` | boolean     | Default `true`. In-app notification only.                                                                                                                                                                   |
| `member_detail`       | text        | `summary` (default) or `detailed`, enforced by a check. Applies to ordinary members only.                                                                                                                   |
| `updated_at`          | timestamptz | When the row last changed.                                                                                                                                                                                  |
| `updated_by_user_id`  | uuid, null  | Who changed it; set null on delete.                                                                                                                                                                         |

There is no column for a threshold, a retention window, a channel, a suppression rule or a detection
switch. A tenant preference that could disable a platform control would be a security hole with a
friendly label, so the schema has nowhere to put one.

The table stores no finding, case, alert or event. The console derives everything it shows from the
OLAJI tables, filtered by organisation, and the only per-tenant state is this row. Absence of a row
is meaningful: it means the defaults (`summary`, notifications on, no contact) apply, and no
notification is sent until a contact is chosen.

Deleting an organisation removes its row; deleting a contact or the last editor nulls the reference
and leaves the preference intact.

## 9. Conventions

- UUID primary keys (`gen_random_uuid()`), except reference tables that use natural ISO codes.
- `timestamptz` for every timestamp; monetary values as `numeric(18,2)`; currency always explicit.
- Enum types for closed vocabularies; arrays only for small, filterable sets (`applicant_types`).
- Snake_case in SQL, camelCase in TypeScript.
- Every table that stores user data has a documented owner and deletion rule (above).

Machine identities follow the same rules as people, with one addition: they own nothing. Their
records are owned by the platform owner who created them, their data is the projection they were
granted, and deleting the principal cascades to its tokens, nonces, idempotency keys and proposals
while audit events keep their `actor_integration_id` reference set to null.
