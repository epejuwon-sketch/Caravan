# CARAVAN data model (P04)

Scope: the relational foundation only. This document describes what exists in the database
today, which invariants the database itself enforces, and what is deliberately still absent.

## 1. Design rules

1. **Integrity lives in the database.** Every rule that can be a check constraint, unique index,
   foreign key or trigger is one. Application code cannot be the only guard on publication,
   ownership or money.
2. **Provenance is structural.** An opportunity cannot reach `published` without a human-accepted
   source row. That is enforced by a trigger, not by convention.
3. **Append-only history.** `audit_events`, `opportunity_status_history`,
   `application_status_history`, `opportunity_source_checks`,
   `discovery_candidate_changes` and `discovery_run_errors` reject `UPDATE` and
   `DELETE`.
   Corrections are new rows.
4. **Money is exact.** Amounts are `bigint` minor units plus an ISO 4217 code. Floats are never
   used. A ceiling of 10^15 minor units keeps every value inside the JavaScript safe-integer range.
5. **Reference data is explicit.** Only reviewed vocabularies are seeded. No cities, no countries
   beyond Nigeria and the United Kingdom, no organisations, no opportunities.
6. **Forward-only migrations.** There is no down migration; recovery is restore from backup. A new
   database and an upgraded database are both verified by the test suite.

## 2. Module layout

```
src/modules/database/
  client.ts                 pooled client, singleton
  migrations.ts             drizzle migrate + status
  errors.ts                 postgresErrorCode(), toAppErrorFromDatabase()
  transactions.ts           withTransaction()
  schema/
    index.ts                re-exports every table module
    infrastructure.ts       schema_metadata, schema_metadata_history (0000)
    enums.ts                every pg enum + TypeScript unions
    geography.ts            currencies, countries, administrative_regions, cities
    reference.ts            applicant_types, organisation_types, provider_types,
                            business_stages, sectors, document_categories, funding_categories
    users.ts                users, applicant_profiles, applicant_profile_categories
    organisations.ts        organisations, organisation_memberships
    funding-providers.ts    funding_providers
    opportunities.ts        opportunities, opportunity_categories, opportunity_countries,
                            opportunity_status_history
    opportunity-evidence.ts opportunity_sources, opportunity_source_checks
    eligibility.ts          eligibility_criteria
    documents.ts            documents (metadata only)
    applications.ts         applications, application_status_history
    application-work.ts     application_questions, application_responses,
                            application_response_versions, application_budget_items,
                            application_funding_requests, application_tasks,
                            application_notes, application_awards,
                            application_disbursements
    audit.ts                audit_events
  seed/reference-data.ts    idempotent reference seed
  repositories/             typed data access, one module per aggregate
```

`drizzle.config.ts` points at `./src/modules/database/schema`, so a new table file only needs to be
re-exported from `schema/index.ts` before `npm run db:generate`.

## 3. Tables

### Geography and vocabulary

| Table                    | Key columns                                       | Notable constraints                                                        |
| ------------------------ | ------------------------------------------------- | -------------------------------------------------------------------------- |
| `currencies`             | `code` char(3) PK, `minor_unit`                   | code `^[A-Z]{3}$`, minor unit 0–4                                          |
| `countries`              | `code` char(2) PK, `default_currency_code`        | code `^[A-Z]{2}$`, FK to currencies                                        |
| `administrative_regions` | `id`, `country_code`, `code`, `kind`, `parent_id` | unique `(country_code, code)`, self-parent rejected, kind vocabulary check |
| `cities`                 | `id`, `country_code`, `region_id`, `name`         | case-insensitive unique name per region and per country-without-region     |
| `applicant_types`        | `slug` PK                                         | slug format, active flag                                                   |
| `organisation_types`     | `slug` PK                                         | slug format                                                                |
| `provider_types`         | `slug` PK                                         | slug format                                                                |
| `business_stages`        | `slug` PK                                         | slug format                                                                |
| `sectors`                | `slug` PK                                         | slug format                                                                |
| `document_categories`    | `slug` PK                                         | slug format                                                                |
| `funding_categories`     | `slug` PK, `parent_slug`                          | self-reference for sub-categories                                          |

### Identity

| Table                          | Key columns                                                                       | Notable constraints                                                                                 |
| ------------------------------ | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `users`                        | `id`, `email`, `email_normalized` unique, `status`, `deleted_at`                  | normalised email must equal `lower(btrim(email))`, shape check, `deleted` status ⟺ `deleted_at` set |
| `applicant_profiles`           | `user_id` unique, `applicant_type_slug`, country/region/city, `completion_status` | one profile per user, FK `RESTRICT` on the applicant type                                           |
| `applicant_profile_categories` | `(profile_id, category_slug)` PK                                                  | interest set                                                                                        |

`users` holds identity only. Credentials, sessions and tokens live in their own tables, so a
future passwordless or SSO login does not alter this table.

| Table              | Key columns                                                                                                  | Notable constraints                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `auth_credentials` | `user_id` PK, `password_hash` (Argon2id), `failed_attempts`, `locked_until`, `password_changed_at`           | one row per user, cascade on user delete                                                 |
| `auth_sessions`    | `id` PK (the id carried in the JWT), `user_id`, `expires_at`, `last_seen_at`, `revoked_at`, `revoked_reason` | only a live row makes a token usable; `ip_hash` is a SHA-256 digest, never a raw address |
| `auth_tokens`      | `token_hash` unique, `purpose` (`email_verification` \| `password_reset`), `expires_at`, `consumed_at`       | raw tokens are never stored; single use; cascade on user delete                          |

See [`docs/AUTHENTICATION.md`](AUTHENTICATION.md) for the flows and the threat model.

### Organisations

| Table                      | Key columns                                                                                                 | Notable constraints                                                                                                                                     |
| -------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `organisations`            | `legal_name`, `display_name`, `organisation_type_slug`, `country_code`, `registration_identifier`, `status` | legal name unique per country (case-insensitive), archived ⟺ `archived_at`, website must be `http(s)`                                                   |
| `organisation_memberships` | `organisation_id`, `user_id` or `invited_email`, `role`, `status`                                           | exactly one active owner per organisation (partial unique index), one row per user or invite per organisation, `active` requires a user and `joined_at` |

`registration_identifier` is private. It is not part of any public projection and must not be
selected by public queries.

### Providers and opportunities

| Table                        | Key columns                                                                                                                 | Notable constraints                                                                                                                                           |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `funding_providers`          | `slug`, `official_name`, `provider_type_slug`, `official_website_url`, `verification_status`                                | slug unique and URL-safe, official name unique (case-insensitive)                                                                                             |
| `opportunities`              | `slug`, `title`, `summary`, `description`, `provider_id`, `status`, dates, money, URLs                                      | slug unique, `closes_at > opens_at`, funding min ≤ max, currency required when an amount exists, published ⟺ `published_at` set, archived ⟺ `archived_at` set |
| `opportunity_categories`     | `(opportunity_id, category_slug)` PK                                                                                        | category coverage                                                                                                                                             |
| `opportunity_countries`      | `(opportunity_id, country_code)` PK                                                                                         | country coverage                                                                                                                                              |
| `opportunity_status_history` | `from_status`, `to_status`, `actor_type`, `actor_user_id`, `evidence_id`, `reason`                                          | append-only; `verified`/`published` require `actor_type = 'user'` with a user id; no-op transitions rejected                                                  |
| `opportunity_sources`        | `source_url`, `source_title`, `source_type`, `retrieved_at`, `last_checked_at`, `status`, `reviewer_user_id`, `reviewed_at` | URL unique per opportunity, `http(s)` only, checked ≥ retrieved, `accepted` requires a reviewer and review timestamp                                          |
| `opportunity_source_checks`  | `source_id`, `outcome`, `http_status`, `content_sha256`                                                                     | append-only, HTTP status 100–599                                                                                                                              |
| `eligibility_criteria`       | `criterion_type`, `requirement`, one payload column                                                                         | exactly the payload column matching the type is present, all others null; age range ordered                                                                   |

### Discovery

| Table                         | Key columns                                                                                                        | Notable constraints                                                                                                     |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `discovery_sources`           | `slug`, `base_url`, `retrieval_method`, `strategy`, `allowed_domains`, `polling_interval_minutes`, `status`        | slug unique, https base URL, allow-list non-empty, interval 5 min–30 days, base host inside the allow-list              |
| `discovery_candidates`        | `source_id`, `canonical_url`, `content_sha256`, `extracted` jsonb, `extraction_method`, `status`, `opportunity_id` | one row per `(source, canonical_url)`, ingestion requires an opportunity id, SHA-256 hex, extraction status vocabulary  |
| `discovery_candidate_changes` | `candidate_id`, `previous_sha256`, `current_sha256`, `changed_fields`, `previous_values`, `current_values`         | append-only; a change must alter the hash or name at least one field                                                    |
| `discovery_candidate_matches` | `candidate_id`, `matched_candidate_id` xor `matched_opportunity_id`, `method`, `score_basis_points`                | exactly one match target, score 0–1000, unique per candidate/method/target, resolution timestamp required when resolved |
| `discovery_runs`              | `source_id`, `trigger`, `status`, `counts`, `started_at`, `finished_at`, `initiated_by`                            | one live run per source (partial unique index), `initiated_by` is an internal purpose, finished runs have an end time   |
| `discovery_run_errors`        | `run_id`, `stage`, `code`, `message`, `url`                                                                        | append-only                                                                                                             |

Discovery may create a provider (`unverified`), a draft opportunity, a pending
source and pending claims. It cannot accept evidence or change a status; see
`docs/DISCOVERY.md` §1.

### Applications, documents, audit

| Table                          | Key columns                                                                                  | Notable constraints                                                                                            |
| ------------------------------ | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `documents`                    | `owner_user_id` xor `owner_organisation_id`, `category_slug`, `storage_key`, `upload_status` | exactly one owner, `uploaded` requires storage provider, key and size, checksum is SHA-256 hex                 |
| `applications`                 | `opportunity_id`, `owner_user_id` xor `owner_organisation_id`, `status`, `submitted_at`      | one application per owner per opportunity, exactly one owner, submitted-family statuses require `submitted_at` |
| `application_status_history`   | `from_status`, `to_status`, `actor_type`, `actor_user_id`                                    | append-only, no-op transitions rejected                                                                        |
| `application_questions`        | `application_id`, `position`, `prompt`, `required`, `word_limit`, `character_limit`          | one order per application, limits positive                                                                     |
| `application_responses`        | `question_id`, `body`, `status`, `version`                                                   | one current response per question, version increments on save                                                  |
| `application_budget_items`     | `application_id`, `label`, `quantity`, `unit_cost_minor`, `total_minor`, `contribution`      | total equals quantity × unit cost, computed in `BigInt`; amounts are integer minor units                       |
| `application_funding_requests` | `application_id`, `requested_amount_minor`, `currency_code`                                  | one request per application; amount and currency given together                                                |
| `application_tasks`            | `application_id`, `title`, `status`, `due_at`, `due_source`                                  | a `funder` due date must match the opportunity's closing date                                                  |
| `application_notes`            | `application_id`, `body`, `visibility`                                                       | `internal` notes are written and read by reviewers only                                                        |
| `application_awards`           | `application_id`, `amount_minor`, `currency_code`, `verification_status`, `evidence_note`    | one award per application; starts `unverified` and only a reviewer marks it `reviewed`                         |
| `application_disbursements`    | `award_id`, `sequence`, `amount_minor`, `status`, `evidence_note`                            | confirmed and received instalments require an evidence note; the sum cannot exceed the award                   |
| `audit_events`                 | `event_type`, `entity_type`, `entity_id` or `entity_ref`, `actor_*`, `metadata` jsonb        | append-only, metadata must be a JSON object ≤ 4 KB, entity reference required                                  |

## 4. Opportunity lifecycle

```
draft → pending_review → verified → published → expired
             ↓              ↓          ↓
          rejected        rejected   archived
             ↓
           draft
```

Enforced at three layers:

1. **Repository** (`transitionOpportunityStatus`) rejects edges outside the map and appends the
   history row in the same transaction.
2. **Check constraint** rejects a history row that records `verified` or `published` by a
   non-human actor.
3. **Trigger** rejects a transition into `published` unless `published_at` is set and at least one
   `opportunity_sources` row is `accepted`.

An AI or ingestion pipeline can therefore create `draft` records and `pending` evidence. It cannot
produce a published opportunity. Who is allowed to review is an authorisation question for P05/P06;
the database currently records the reviewer, it does not verify their role.

## 5. Money

`funding_min_minor` and `funding_max_minor` are `bigint` columns read into JavaScript numbers. The
check `funding_* <= 10^15` guarantees no precision loss. Formatting and display are a P09 concern;
no currency conversion exists and none should be implied.

## 6. Seed data

`npm run db:seed` writes:

- 4 currencies (NGN, GBP, USD, EUR)
- 2 countries (NG, GB)
- 41 administrative regions (36 Nigerian states + FCT, 4 UK nations)
- 7 applicant types, 12 organisation types, 10 provider types, 5 business stages, 11 sectors,
  11 document categories, 11 funding categories

It is idempotent (`ON CONFLICT DO UPDATE`), creates no domain records, and refuses to run in
production without `ALLOW_PROD_SEED=true`.

## 7. What is deliberately absent

- Authentication tables (users, sessions, verification tokens) — P05.
- Object storage wiring, upload endpoints, malware scanning — P11. `documents` stores metadata
  only; `storage_key` is nullable and never exposed by the metadata projection.
- Plans, prices, subscriptions, entitlements, payments — P13/P14. The audit found no approved
  pricing, so no commercial schema was invented.
- Notifications, saved searches, search indexes — P09/P12.
- Admin console, background scheduler. P08 adds an internal `/review` screen and CLI provisioning;
  it adds no public HTTP surface.
- Row-level security. Authorisation is enforced in the application layer in P05/P06 and must be
  backed by tests before any multi-tenant read path ships.

## 8. Review domain (P08)

Eleven tables carry the human review workflow. All are additive; nothing existing was deleted.

| Table                          | Purpose                                                        | Notes                                                                   |
| ------------------------------ | -------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `reviewers`                    | One row per user granted review authority                      | `status` is `active`, `suspended` or `revoked`; unique on `user_id`     |
| `reviewer_permissions`         | The specific things a reviewer may do                          | Unique on (`reviewer_user_id`, `permission`) where `revoked_at is null` |
| `reviewer_events`              | Grant, suspend, reactivate, revoke and permission changes      | Append-only trigger                                                     |
| `review_assignments`           | Who holds a record, and since when                             | Partial unique index: one active holder per subject                     |
| `review_decisions`             | Candidate and record decisions                                 | Append-only trigger; stores previous/new state                          |
| `evidence_decisions`           | Accept/reject/inconclusive/request-more for a claim            | Append-only trigger; reason is required                                 |
| `claim_conflicts`              | Two accepted claims that disagree                              | Open conflicts block verification                                       |
| `duplicate_resolutions`        | One row per resolved candidate match                           | Unique on `match_id`                                                    |
| `discovery_change_assessments` | Impact of a `discovery_candidate_changes` row                  | Unique on `change_id`; idempotent sweeps                                |
| `opportunity_status_history`   | Every lifecycle transition with actor and reason               | Append-only trigger                                                     |
| `review_tasks`                 | Recheck, conflict, material-change and source-unavailable work | Optimistic `version` for concurrent closes                              |

Columns added to existing tables: `opportunities.published_at`, `opportunities.archived_at`,
`opportunity_sources.last_attempted_at`, `opportunity_sources.last_success_at`,
`opportunity_evidence.last_attempted_at`, plus `opportunities.merged_into_opportunity_id` (P07).

Check constraints worth knowing:

- `opportunities_published_at_matches_status`: `published`/`expired`/`suspended`/`withdrawn` must
  have `published_at`; `draft`/`pending_review`/`verified`/`rejected` must not. `archived` may have
  either, because archiving a published record keeps its publication date.
- `opportunity_sources_attempt_after_retrieval`: a check attempt cannot precede retrieval.

Enums extended in P08: `evidence_status` gains `inconclusive`, `requires_recheck`, `superseded`;
`opportunity_status` gains `suspended`, `withdrawn`. Enum values are appended, never reordered.

## 9. Adding a migration

```bash
# 1. edit or add a file under src/modules/database/schema/ and export it from index.ts
npm run db:generate            # writes drizzle/000N_*.sql and a snapshot
# 2. review the SQL; append hand-written triggers/functions if needed
npm run db:migrate             # local database
npm run db:status
npm run test:db                # fresh-database + upgrade coverage
```

`drizzle-kit` does not model triggers. The three trigger groups in `0001_core_domain.sql` and the
six review triggers appended by hand to `0008_human_verification.sql` must be copied into any
migration that recreates those tables. P08 also split a generated migration in two
(`0007_enum_extensions.sql` adds enum values; `0008_human_verification.sql` creates the tables that
use them) because PostgreSQL refuses to use a new enum value in the transaction that adds it.
