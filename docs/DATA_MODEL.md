# CARAVAN — Data Model

Source of truth: `src/server/db/schema/*.ts`. Migrations: `drizzle/`. The model has 24 tables after
milestone 2 — enough to support discovery, verification, authentication, organisations, workspace
and administration without speculative tables for features that do not exist yet.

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

| Table                    | Purpose                                                 | Notes                                                                      |
| ------------------------ | ------------------------------------------------------- | -------------------------------------------------------------------------- |
| `regions`                | Macro regions (Africa, Americas, Asia, Europe, Oceania) | `code` is the primary key                                                  |
| `currencies`             | ISO 4217 currencies with symbol and minor units         | `JPY` and `XOF` use 0 minor units                                          |
| `countries`              | ISO 3166-1 alpha-2 countries                            | `region_code`, `currency_code`, `is_launch_market`; code must be uppercase |
| `opportunity_categories` | Thematic taxonomy, optionally hierarchical              | Slug format enforced; `parent_id` self-reference                           |
| `subscription_plans`     | Commercial plan definitions                             | Seeded inactive and unpriced; billing is milestone 11                      |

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

| Table                      | Purpose                          | Key rules                                                                 |
| -------------------------- | -------------------------------- | ------------------------------------------------------------------------- |
| `funding_providers`        | Institutions that fund           | Unique slug; provider type; optional country                              |
| `opportunity_sources`      | Where an opportunity was found   | URL required and must be http(s); source kind records how it was obtained |
| `opportunities`            | The funding record               | See constraints below                                                     |
| `eligibility_requirements` | Structured requirements          | `kind`, mandatory flag, ordering; cascade delete with the opportunity     |
| `source_verifications`     | Append-only verification history | Method, result, reviewer, evidence URL, timestamp                         |

### Opportunity fields

Identity (`id`, `slug`, `title`, `summary`, `description`), classification (`funding_type`,
`category_id`, `provider_id`, `source_id`), money (`currency_code`, `amount_min`, `amount_max`,
`amount_is_estimate`), geography (`geographic_scope`, `country_code`, `region_code`), applicants
(`applicant_types` array, `eligibility_summary`), timing (`opens_at`, `closes_at`), provenance
(`official_url`, `source_id`), governance (`verification_status`, `publication_status`,
`last_verified_at`, `verified_by_user_id`, `published_at`), lifecycle (`created_by_user_id`,
`created_at`, `updated_at`, `deleted_at`).

### Opportunity constraints enforced by the database

| Constraint                                      | Rule                                                                                     |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `opportunities_slug_format`                     | Lowercase alphanumeric with single hyphens                                               |
| `opportunities_amount_range`                    | `amount_max >= amount_min` when both present                                             |
| `opportunities_amounts_non_negative`            | Amounts cannot be negative                                                               |
| `opportunities_amount_requires_currency`        | An amount without a currency is rejected                                                 |
| `opportunities_dates_ordered`                   | `closes_at > opens_at` when both present                                                 |
| `opportunities_official_url_scheme`             | Official URL must be http(s)                                                             |
| `opportunities_published_requires_verification` | A record can only be `published` when it is `verified` **and** `last_verified_at` is set |

That last constraint is the governance guarantee: no application bug, migration or script can
publish an unverified opportunity.

Indexes cover publication status plus soft-delete, closing date, funding type, country and a GIN
index on `applicant_types` for array filtering.

## 5. Workspace

| Table                 | Purpose                                     | Key rules                                                                               |
| --------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------- |
| `saved_opportunities` | Private shortlist                           | Unique per `(user_id, opportunity_id)`; optional organisation context                   |
| `applications`        | Tracking record for pursuing an opportunity | Non-draft statuses require `submitted_at`; `opportunity_id` uses `ON DELETE RESTRICT`   |
| `documents`           | Document metadata                           | Max 25 MiB per file, positive size, unique storage key; bytes live outside the database |
| `notifications`       | In-app notification records                 | Per-user index on read state                                                            |
| `audit_events`        | Append-only audit trail                     | Actor type, action, entity, organisation, redacted metadata, salted IP hash             |

## 6. Ownership and access rules

| Record                     | Owner                                  | Who may read                                                                                             | Who may write                                                                      |
| -------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `users`                    | The user                               | The user; platform admins for support actions                                                            | The user (profile); platform admins (status/role)                                  |
| `organisations`            | The organisation                       | Active members; platform admins                                                                          | Organisation owner/admin; platform admins                                          |
| `organisation_members`     | The organisation                       | Active members; the member themselves                                                                    | Organisation owner/admin                                                           |
| `organisation_invitations` | The organisation                       | Organisation owner/admin; the invited address can read its own invitation                                | Organisation owner/admin; the invited user may accept/decline their own invitation |
| `sessions`                 | The user                               | The user (own sessions only); never exposed to other users                                               | Revoked by the user or by identity services on password change/reset/deactivation  |
| `dev_email_outbox`         | The environment                        | Nobody in production (only written when explicitly enabled for development/tests)                        | The email module only                                                              |
| `saved_opportunities`      | The user                               | The user only                                                                                            | The user only                                                                      |
| `applications`             | The applicant user and/or organisation | Applicant; active organisation members per role                                                          | Applicant; organisation roles with `org.applications.manage`                       |
| `documents`                | Uploader / organisation / application  | Owner, active organisation members, application owner                                                    | Owner and organisation roles with document permission                              |
| `notifications`            | The user                               | The user only                                                                                            | System services                                                                    |
| `opportunities`            | The platform                           | Everyone once published and verified; staff before that                                                  | Reviewers and admins per permission matrix                                         |
| `audit_events`             | The platform                           | Platform roles with `platform.audit.read`; organisation roles with `org.audit.read` for their own events | Append-only through the audit module                                               |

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

## 8. Conventions

- UUID primary keys (`gen_random_uuid()`), except reference tables that use natural ISO codes.
- `timestamptz` for every timestamp; monetary values as `numeric(18,2)`; currency always explicit.
- Enum types for closed vocabularies; arrays only for small, filterable sets (`applicant_types`).
- Snake_case in SQL, camelCase in TypeScript.
- Every table that stores user data has a documented owner and deletion rule (above).
