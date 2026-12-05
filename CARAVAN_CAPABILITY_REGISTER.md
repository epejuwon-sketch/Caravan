# CARAVAN — Capability Register

| Field | Value |
|---|---|
| Document | CARAVAN_CAPABILITY_REGISTER.md |
| Baseline commit | `041943ae7f4ee060ec1ca39ee1985b4d95f97a96` |
| Baseline date | 2026-12-03 |
| Evidence source | `git ls-tree -r HEAD` → `README.md` only; GitHub API repo size 0 KB; 1 commit |
| Status vocabulary | IMPLEMENTED · TESTED · VERIFIED · PARTIALLY_IMPLEMENTED · SIMULATED · BLOCKED · NOT_IMPLEMENTED |

## How to read this register

- **Status** describes reality at the baseline commit, not intent.
- **Evidence** is what was observed. "No code" is shorthand for: the repository tree contains only `README.md`.
- **Milestone** is the roadmap prompt in which the capability is expected to become IMPLEMENTED.
- A capability becomes **VERIFIED** only when a browser test or manual acceptance run has exercised it end-to-end against a deployed environment. Unit tests alone yield **TESTED**, never VERIFIED.

## Summary

| Status | Count |
|---|---|
| IMPLEMENTED | 2 |
| TESTED | 74 |
| VERIFIED | 3 (public opportunity listing and detail; published-only catalogue reads) |
| PARTIALLY_IMPLEMENTED | 19 |
| SIMULATED | 0 |
| BLOCKED | 8 (blocked capability dependencies B-01…B-08) |
| NOT_IMPLEMENTED | 53 |

Total capability rows: 151. Counts exclude the blocked-dependency table, which lists prerequisites rather than capabilities. Counts last recomputed at P08 by parsing every capability row in this file.

Last updated: P20 — privacy tooling, security audit, accessibility gate and production-gate evidence (branch `feat/caravan-foundation`, 2026-12-05); rows I-10, G-05, G-07…G-09, G-11 revised. Evidence is in `CARAVAN_VERIFICATION_LEDGER.md` §AD.

Prior update: Prompt 08/09 enterprise administration and commercial governance (branch `feat/caravan-foundation`, 2026-12-04); rows C-01…C-09, AD-01…AD-13, G-10 and the commercial/admin sections changed, so the summary counts above are stale from P09 onwards. Evidence is in `CARAVAN_VERIFICATION_LEDGER.md` §U. Prior update: P08 human verification (branch `p08-human-verification`, 2026-12-03). Evidence for P02 is in `CARAVAN_VERIFICATION_LEDGER.md` §G, P03 in §H, P04 in §I, P05 in §J, P05-1 in §K, P06 in §L, P06-1 in §M, P07 in §N and P08 in §O. VERIFIED still means "exercised locally against a production build", not "deployed": nothing is deployed and no transactional email provider is connected.

## Platform foundation

| ID | Capability | Status | Evidence | Milestone |
|---|---|---|---|---|
| F-01 | Application scaffold / build system | TESTED | Next.js 16.5.0 + React 19.3.1 + TypeScript 5.9 strict; `npm run build` succeeds; 18 Playwright tests pass against the production build (ledger G-01, G-08) | P02 |
| F-02 | Environment configuration contract | TESTED | `src/modules/config/env-spec.ts` + `env.ts`; 14 unit tests cover missing, blank, invalid, enum, boolean, production-only and secret-leak cases (G-04) | P02 |
| F-03 | CI pipeline (lint, typecheck, test, build) | IMPLEMENTED | `.github/workflows/ci.yml` (verify + browser jobs, Postgres 17 service) and `security.yml` (dependency review, audit, CodeQL) committed; **never executed on GitHub yet** | P02 |
| F-04 | Database schema & migrations | TESTED | Drizzle 0.45 + postgres.js client, migration harness, `0000_foundation` plus `0001_core_domain` (30 tables, 21 enums, triggers). Fresh-database and upgrade paths both exercised; 73 database tests pass (I-01…I-12) | P04 |
| F-05 | Background job runner / scheduler | PARTIALLY_IMPLEMENTED | Discovery has a credential-gated HTTP trigger (`/api/cron/discovery`) that runs the same path as a manual pass and records `trigger = 'schedule'`; no queue, worker or hosted cron is provisioned | P18 |
| F-06 | Object storage for user files | NOT_IMPLEMENTED | No storage adapter; `STORAGE_DRIVER=none` is reported as NOT_CONFIGURED | P11 |
| F-07 | Observability (logs, errors, uptime) | PARTIALLY_IMPLEMENTED | Structured JSON logs with redaction, request IDs and health/readiness endpoints are tested; no error tracker, metrics or uptime monitor | P18 |
| F-08 | Backup & restore | PARTIALLY_IMPLEMENTED | `npm run db:verify-restore` checks migrations, row counts, owner/membership/application integrity and audit continuity, and refuses the live URL; procedure and RPO/RTO proposals in `docs/operations/BACKUP_AND_RESTORE.md`. No managed database exists, so no backup and no drill | P21 |
| F-09 | Repository governance (protection, scanning, licence, security policy) | PARTIALLY_IMPLEMENTED | `.gitignore`, `SECURITY.md`, `CONTRIBUTING.md`, governance doc, ADR-001, Dependabot and CodeQL/dependency-review workflows exist; branch protection and licence remain owner decisions | P02 |
| F-10 | Liveness endpoint (`GET /api/health`) | TESTED | 4 unit/API tests and an E2E assertion; never touches the database; no credentials in output (G-04, G-08) | P02 |
| F-11 | Readiness endpoint (`GET /api/health/ready`) with per-subsystem states | TESTED | 9 database-backed tests cover READY, unreachable database (503), missing `DATABASE_URL` (503) and liveness independence (G-06) | P02 |
| F-12 | Security headers and nonce-based CSP | TESTED | `src/proxy.ts` + `src/lib/csp.ts`; 9 unit tests and 3 E2E assertions (CSP nonce, `strict-dynamic`, no inline scripts, HSTS in production). P03 found that static prerendering shipped HTML without the nonce; pages now render dynamically so the nonce reaches every script (G-04, G-08, H-D1) | P02 |
| F-13 | Structured logging with secret redaction | TESTED | `src/lib/logger.ts`; 9 unit tests cover connection strings, provider keys, bearer tokens, hex secrets and nesting (G-04) | P02 |
| F-14 | Request ID correlation | TESTED | `src/lib/request-id.ts` + proxy propagation; 5 unit tests and an E2E echo test (G-04, G-08) | P02 |
| F-15 | Rate limiter library (memory store, not wired) | IMPLEMENTED | `src/lib/rate-limit.ts` with 6 tests; no route uses it yet, so it does not protect anything in production | P17 |
| F-16 | Database error mapping and transactions | TESTED | `src/modules/database/errors.ts` and `transactions.ts`; 6 unit tests + 3 database tests including rollback (G-04, G-06) | P02 |
| F-17 | Migration and destructive-script guards | TESTED | Production migration requires `ALLOW_PROD_MIGRATION=true`; `db:reset` requires token + non-production + `_dev`/`_test` suffix; 4 unit tests plus exercised reset/migrate runs (G-03, G-04) | P02 |
| F-18 | Auth boundary that fails closed | TESTED | `/api/auth/*` returns `503 NOT_CONFIGURED` without `AUTH_SECRET`; with a secret it serves Auth.js and never issues a session without credentials. 10 API tests, 1 E2E test (G-04, G-08, J-11) | P05 |
| F-19 | Payment mode detection and live-key safety gate | TESTED | `src/modules/config/payments.ts`; 13 unit tests covering test/live/mixed/unknown modes and the `BILLING_LIVE_ENABLED` gate; no charge path exists (G-04) | P14 |

## Identity, accounts and organisations

| ID | Capability | Status | Evidence | Milestone |
|---|---|---|---|---|
| I-01 | User registration and login | TESTED | Argon2id credentials, `POST /api/auth/register`, Auth.js Credentials provider, `/login`; database and browser flows pass (J-02, J-05, J-15). Not VERIFIED: no deployment, no real email delivery | P05 |
| I-02 | Email verification and password/magic-link recovery | PARTIALLY_IMPLEMENTED | Verification and reset are implemented with hashed single-use tokens; delivery is the development outbox only. Magic links and a transactional provider are absent (J-03, J-04, J-07) | P05, P17 |
| I-03 | Session management and cookie security | TESTED | JWT plus `auth_sessions` row; 30-day absolute / 7-day idle; revocation on sign-out, reset and idle expiry; `SameSite=Lax`, `HttpOnly`, `Secure` in production; no session list UI (J-06, J-08, J-14) | P05 |
| I-04 | Multi-factor authentication | TESTED | TOTP enrolment with recovery codes (`src/modules/security/mfa.ts`, `mfa:reset`), a session-level verification timestamp, and `assertMfaSatisfied` called on every reviewer authorisation; `MFA_ENFORCEMENT=required` turns it from optional into mandatory and refuses privileged access without an enrolment. Covered by `tests/api/mfa.test.ts` and the browser boundary in `tests/e2e/security.spec.ts`. No passkey or SSO | P17 |
| I-05 | Role-based access control | TESTED | `src/modules/authz/permissions.ts` matrix, membership role changes, ownership transfer, document/application access checks; unit and database tests (J-09, J-10, K-11). No admin roles | P05, P15 |
| I-11 | Repository-level access enforcement | TESTED | Every private read and write takes an `AccessContext` and refuses foreign rows; 24 PostgreSQL isolation tests cover both directions, forged ids, deletes and unauthenticated routes (K-05 to K-14). No row-level security in the database | P05-1, P17 |
| I-06 | Organisation / tenant model | PARTIALLY_IMPLEMENTED | `organisations` table, membership-scoped authorisation, an organisation API and a workspace UI: `/organisation` lists the caller's workspaces, `/organisation/[id]` opens overview, members, settings, reports and audit, each behind its own permission. Browser journeys sign in as an owner and reach every tab; an account in no organisation sees the empty state and gets a 404 for another tenant's workspace URL (AC-06, AC-07). Invitations and row-level security are still absent | P07 |
| I-07 | Organisation membership and invitations | PARTIALLY_IMPLEMENTED | Membership roles, role changes, removal and ownership transfer are implemented and tested; invitation delivery and acceptance are not (J-09) | P07 |
| I-08 | Individual applicant profile | PARTIALLY_IMPLEMENTED | `applicant_profiles` repository plus `GET`/`PATCH /api/account` for display name, locale, country and time zone. Applicant-type and interest selection have no UI yet (J-15) | P07 |
| I-09 | Organisation profile (entity type, sector, size, turnover, geography) | PARTIALLY_IMPLEMENTED | Organisation type, sector, size and geography are modelled. Turnover and employee counts are deliberately absent: no approved definition or collection basis | P05 |
| I-10 | Account deletion / data export | TESTED | `GET /api/v1/privacy/export` returns the caller's account, profile, eligibility answers, assessments, applications and memberships with no password hash, token or other person's row; `POST /api/v1/privacy/delete` erases the account and refuses with `409` when an application, document or owned organisation would be orphaned, writing `privacy.erasure_completed` with counts. `/account/privacy` exposes both. Covered by 5 database tests and 3 browser journeys (AD-01, AD-02) | P17 |

## Opportunity intelligence

| ID | Capability | Status | Evidence | Milestone |
|---|---|---|---|---|
| O-01 | Opportunity data model (canonical field contract) | TESTED | `opportunities` covers title, provider, type, funding structure and amount, currency, opening and closing dates, rolling deadline, application URL and process; reference joins for categories, countries, beneficiary types and required documents (I-01, L-01) | P04 |
| O-02 | Funder / funding-organisation registry | TESTED | `funding_providers` with normalised name, unique slug index, duplicate candidates that are never merged, archive with timestamp and provider source references (L-03) | P04 |
| O-03 | Opportunity lifecycle state machine (draft → pending_review → verified → published → suspended/withdrawn/expired/archived) | TESTED | `ALLOWED_TRANSITIONS` rejects illegal jumps with `CONFLICT`; `verified` and `published` are refused unless the caller supplies a named human actor; every transition appends an append-only history row and an audit event (L-02, O-05) | P06, P08 |
| O-04 | Provenance capture (manual, curated feed, partner API, crawler, AI-assisted) | TESTED | Every candidate records source, run, URL, canonical URL, content hash, extraction method and excerpt; curated CSV/JSON import and HTML/feed/sitemap crawlers write the same provenance; partner API adapters are an interface only. AI assistance is recorded as its own extraction method, with the invocation, prompt version and model beside the suggestion (N-03, N-09, N-14, Y-02) | P07, P19.3a |
| O-05 | Source registry with domain allow-list | TESTED | `discovery_sources` with per-source allow-lists, registration refused outside `admin_console`, plain HTTP refused, retire/suspend transitions (N-02, N-12) | P07 |
| O-06 | Manual curation / admin entry | PARTIALLY_IMPLEMENTED | Create, update and transition exist as service and repository calls only; no admin route or UI, because no admin role exists (L-01, blocked on P15) | P15 |
| O-07 | Curated feed / partner API ingestion | PARTIALLY_IMPLEMENTED | Curated CSV/JSON import reuses the draft path and reports bad rows per row; partner adapters exist as an interface with an empty registry (N-09, N-14) | P07, P08+ |
| O-08 | Automated crawling / discovery | TESTED | SSRF-safe HTTP client, RSS/Atom/JSON Feed/sitemap/HTML connectors, deterministic extraction and draft-only ingestion; disabled by default and exercised only with injected fetchers (N-03…N-08, N-18) | P07 |
| O-09 | AI-assisted discovery (advisory only) | PARTIALLY_IMPLEMENTED | Gemini extraction exists as a reviewer aid: the model proposes claims and a suggestion, each claim must quote the fetched page verbatim or it is dropped, and a claim is marked `explicit`, `ambiguous` or `inferred`. Nothing in the path can verify, publish or expire a record. No live call has been made here, so quality and latency are unmeasured (Y-01, Y-12, Y-L1) | P19.3a |
| O-09a | AI cost, usage and failure accounting | TESTED | `ai_invocations` stores prompt version, requested and served model, token counts, attempts, latency, outcome and an estimated cost from a transcribed rate card; an unpriced model is `COST_UNKNOWN` and counted as unpriced rather than free. Rolling daily request and spend ceilings are read from the database before each call, and configuration cannot raise the per-request limits past their maxima (Y-04, Y-05, Y-06, Y-03) | P19.3a |
| O-09b | Reproducible AI evaluation against real opportunities | PARTIALLY_IMPLEMENTED | `npm run intelligence:evaluate` runs seven cases drawn from the curated register, reports per-case claim agreement, dropped and duplicate claims, latency and cost, and skips a source the governance manifest restricts. Scoring is substring matching, and the harness has only been run without a key, where it reports `NOT_CONFIGURED` (Y-10, Y-11, Y-L3) | P19.3a |
| O-10 | Deduplication across sources | TESTED | Canonical URL, provider+title and title-similarity matching writes `discovery_candidate_matches`; matches are flagged, never merged automatically; resolution is P08 (N-11, O-25) | P07, P08 |
| O-11 | Evidence snapshotting (content hash + archived copy) | PARTIALLY_IMPLEMENTED | `opportunity_sources`, `opportunity_evidence` and `opportunity_source_checks` record publisher, reliability, retrieval time and last-checked time with database checks; no content hash and no archived copy (L-04, L-05) | P08 |
| O-12 | Human verification workflow and reviewer sign-off | TESTED | Reviewer grants with per-permission authority; seven-item checklist that refuses waivers on funder identity, programme identity and availability; verification and publication are separate permissions; a `SystemContext` is refused for both (O-05…O-09). Publication also requires a second person: the reviewer who verified a record cannot publish it, the refusal is reported as `SECOND_PERSON_REQUIRED` before the button is pressed, and the audit row records both identities (AC-02, AC-03) | P08 |
| O-13 | Source re-check / staleness detection | TESTED | `recordSourceCheck` moves `last_attempted_at` on every attempt and `last_checked_at`/`last_success_at` only on success; `freshnessOf` classifies fresh/due/overdue/unavailable; the sweep opens recheck tasks but never withdraws or publishes (O-13, O-14) | P08 |
| O-14 | Expiry and withdrawal handling | TESTED | `withdrawn` and `suspended` are first-class states; withdrawal hides a published record from the public catalogue while preserving `published_at` and history; expiry still has no scheduled job (O-14, O-15) | P08, P18 |
| O-15 | Verification audit trail | TESTED | Append-only `evidence_decisions`, `review_decisions`, `opportunity_status_history` and `reviewer_events` enforced by database triggers; the record screen shows status and decision history (O-19) | P08 |
| O-16 | Public opportunity listing | VERIFIED | `/opportunities` and `/opportunities/[slug]` render published records only, with funder, amount, availability, documents, application links and source evidence; exercised in a production build with a synthetic fixture and by Playwright (L-07, L-08) | P06 |
| O-17 | Search (full text) | PARTIALLY_IMPLEMENTED | Keyword search over title, summary and provider name with `ILIKE` and escaped wildcards; no ranking, stemming or index (L-06) | P09 |
| O-18 | Faceted filtering (geography, sector, eligibility, amount, deadline) | PARTIALLY_IMPLEMENTED | Category, country, applicant type, keyword and closing-after filters are applied in SQL and round-trip through the URL; amount and sector facets are not built (L-06, L-08) | P09 |
| O-19 | Saved searches and alerts | NOT_IMPLEMENTED | No code | P12 |
| O-20 | Eligibility matching (explainable, deterministic) | NOT_IMPLEMENTED | No code | P10 |
| O-21 | Reviewer grants and per-permission authority | TESTED | `reviewers` + `reviewer_permissions` + append-only `reviewer_events`; no reviewer role; suspension applies on the next request; provisioning is CLI-only behind `REVIEWER_PROVISIONING_ENABLED` and a verified operator (O-05) | P08 |
| O-22 | Review queue and record screen | TESTED | `/review` lists ten categories with category/status/country/source/age/assignee/text filters; `/review/[subjectType]/[id]` renders sources, claims, conflicts, duplicates, checklist, publication and lifecycle forms. Browser tests cover the access gate, a signed-in reviewer opening the queue, an applicant being shown the gate instead of the queue, and sitemap exclusion (O-06, O-20, AC-04, AC-05) | P08 |
| O-23 | Evidence accept / reject with a meaningful-excerpt rule | TESTED | `decideEvidence` requires an eligible reviewer, a reason, and source text that is more than a bare link; decisions are append-only and audit-logged (O-07) | P08 |
| O-24 | Claim conflict detection and resolution | TESTED | Accepted claims that disagree produce a `claim_conflicts` row and a task; open conflicts block verification; resolution needs a code and a note (O-08) | P08 |
| O-25 | Duplicate confirmation with non-destructive merge | TESTED | `confirmed_duplicate` requires a canonical record, archives the duplicate with `merged_into_opportunity_id`, marks the candidate `duplicate`, and refuses publication of a merged record; nothing is deleted (O-10) | P08 |
| O-26 | Material-change demotion and recheck tasks | TESTED | `sweepMaterialChanges` classifies changed fields, suspends published records, marks affected claims `requires_recheck`, opens one task and is idempotent; presentational changes do nothing (O-13) | P08 |
| O-27 | Reviewer provisioning CLI | TESTED | `npm run reviewer:provision` with grant/suspend/reactivate/revoke/grant-permission/revoke-permission/list; refuses an unverified operator, a deleted target and a duplicate grant (O-21) | P08 |
| O-28 | Append-only review history | TESTED | Database triggers reject `UPDATE` and `DELETE` on `evidence_decisions`, `review_decisions`, `opportunity_status_history` and `reviewer_events`; verified in the db suite (O-19) | P08 |
| O-29 | Structure-aware funding statements | TESTED | `opportunity_funding_statements` (migration 0030) stores money, rate, pool, cap and range statements with their own wording, currency, period, basis points, award count and tier label; the public page renders them as statements and `formatFunding` never turns a rate or a pool into one award figure. The remediation plan reads statements from the same table, so a corrected source rewrites wording rather than inventing an amount (AC-01, AC-10) | P19.4 |

## Application workflow

| ID | Capability | Status | Evidence | Milestone |
|---|---|---|---|---|
| A-01 | Application tracker (per opportunity, per organisation) | TESTED | `applications` row per owner per opportunity, owner is a user xor an organisation; a second live application is a `CONFLICT` that names the existing record; list and workspace reads are owner-scoped and a foreign id is `NOT_FOUND` (T-01, T-02, T-05) | Prompt 07 |
| A-02 | Application stages and status history | TESTED | 13 statuses with separate applicant and reviewer transition tables; every move appends `application_status_history` and an audit event; an illegal move is a `CONFLICT`; terminal records refuse edits (T-03, T-04, T-06, T-07) | Prompt 07 |
| A-02a | Explicit, auditable submission | TESTED | `POST …/submit` requires `confirmed: true`, records who said it and when, and cannot be triggered by a transition; a second submission is a `CONFLICT` (T-06) | Prompt 07 |
| A-02b | Application questions with versioned responses | TESTED | `application_questions` and `application_responses`/`…_versions`; word and character limits validated; each save increments the version (T-08) | Prompt 07 |
| A-02c | Budget and funding request in integer minor units | TESTED | Line total computed from quantity × unit cost in `BigInt`; requested amount and currency must be given together; totals per contribution (T-09) | Prompt 07 |
| A-02d | Tasks and milestones with honest deadlines | TESTED | A `funder` due date must equal the opportunity's closing date; an invented date is refused; completion timestamp recorded (T-10) | Prompt 07 |
| A-02e | Notes with applicant and internal visibility | TESTED | An applicant cannot write an internal note; internal notes are excluded from the applicant's own list (T-11) | Prompt 07 |
| A-02f | Awards and disbursements, separated from plan | TESTED | An award is recorded only at `offer_received`, starts `unverified`, is reviewed by a reviewer, and disbursements cannot exceed the awarded amount; planned, confirmed and received are separate sums (T-12 … T-15) | Prompt 07 |
| A-02g | Reviewer queue and decision record | TESTED | `GET /api/v1/applications/review-queue` and `POST …/review` require `application.review`; an account without reviewer access is refused (T-12, T-18) | Prompt 07 |
| A-03 | Readiness checklist generated from opportunity requirements | TESTED | Published templates in `src/modules/readiness/templates.ts` are evaluated by `rules.ts` against the profile snapshot, the opportunity's required documents and the applicant's claims; 12 rule tests and 6 database tests cover it (S-01, S-02) | P10 |
| A-04 | Readiness scoring with explanations | TESTED | `readinessSummary` returns `ready_for_application \| requires_review \| needs_information \| in_progress \| not_started` with per-requirement reasons; no percentage or probability is produced (S-03) | P10 |
| A-04a | Applicant claims on a checklist, with unverified items stopping at review | TESTED | `readiness_claims` stores status, note and the applicant's own wording; a document that needs verification can never reach `provided`; one applicant's claims are invisible to another (S-04) | P10 |
| A-04b | Next actions derived from criteria and readiness, with the funder's deadline | TESTED | `buildActionPlan` writes `applicant_actions` idempotently; `dueAt` copies the stated closing date and is `null` for a rolling programme (S-05) | P10 |
| A-05 | Document upload | NOT_IMPLEMENTED | No upload path | P11 |
| A-06 | Document storage with tenant isolation | NOT_IMPLEMENTED | No storage | P11 |
| A-07 | Upload validation (MIME, size, extension, malware scan) | NOT_IMPLEMENTED | No pipeline | P11 |
| A-08 | Document versioning and retrieval via signed URLs | NOT_IMPLEMENTED | No code | P11 |
| A-09 | Document expiry / retention enforcement | NOT_IMPLEMENTED | No policy in code | P17 |
| A-10 | Deadlines and reminders | NOT_IMPLEMENTED | No scheduler | P12 |

## Notifications and communication

| ID | Capability | Status | Evidence | Milestone |
|---|---|---|---|---|
| N-01 | Transactional email transport | PARTIALLY_IMPLEMENTED | Resend adapter with timeout, bounded retry, idempotency key and header-injection refusal (`tests/unit/email-transport.test.ts`); outcomes in `email_deliveries` as a recipient digest (`tests/db/email-delivery.test.ts`). No provider account, so production delivery is unverified and registration answers `503` | P21 |
| N-02 | Email templates and versioning | NOT_IMPLEMENTED | No templates | P12 |
| N-03 | In-app notification centre | NOT_IMPLEMENTED | No code | P12 |
| N-04 | Notification preferences and suppression | NOT_IMPLEMENTED | No code | P12 |
| N-05 | SMS / WhatsApp channel | NOT_IMPLEMENTED | No integration | Post-launch |

## Commercial

| ID | Capability | Status | Evidence | Milestone |
|---|---|---|---|---|
| C-01 | Plan catalogue (Free, $19, $49, $99, $249, Custom) | TESTED | Six plans seeded as proposals; paid plans and every price stay `proposed` until an operator activates them; only the free plan's application limit is live (`tests/db/commercial-plans.test.ts`, 4 tests) | P13 |
| C-02 | Entitlements and feature gating | TESTED | Entitlement resolution and gating covered by `tests/unit/commercial-entitlements.test.ts` and `tests/db/commercial-entitlements.test.ts` | P13 |
| C-03 | Subscription lifecycle (trial, active, past-due, cancelled) | TESTED | Checkout, activation on matching amount/currency, one live subscription per account, cancel-at-period-end, suspend/reinstate, complimentary revocation, scheduled plan change (`tests/db/commercial-subscriptions.test.ts`, 11 tests) | P13 |
| C-04 | Paystack integration (sandbox) | SIMULATED | Adapter in `src/modules/commercial/providers/paystack.ts` converts major to minor units, refuses live checkout even with a live key, and sends the amount to the provider; exercised only with an injected fetch, never against a Paystack sandbox account (`tests/unit/commercial-providers.test.ts`) | P14 |
| C-05 | Flutterwave integration (sandbox) | SIMULATED | Adapter verifies the static `verif-hash` header and shares the amount conversion; no sandbox account contacted (`tests/unit/commercial-providers.test.ts`) | P14 |
| C-06 | Webhook signature verification and idempotency | TESTED | Paystack HMAC verified and a tampered body rejected; a repeated event settles its invoice once; a failed signature is recorded as a failed event (`tests/unit/commercial-providers.test.ts`, `tests/db/commercial-billing.test.ts`) | P14 |
| C-07 | Payment mode guard (test vs live) | TESTED | `src/modules/config/payments.ts` classifies keys into `TEST`/`LIVE`/`MIXED`/`UNKNOWN`, flags live keys as unsafe without an approval flag, and never echoes key material; 15 unit tests (S-13) | P14 |
| C-08 | Invoices / receipts / reconciliation | TESTED | Invoices computed from integer minor units, partial payment tracked, overpayment refused, privacy scoped to the subject (`tests/db/commercial-billing.test.ts`, 5 invoice tests); no PDF or email delivery | P14 |
| C-09 | Live billing activation gate | PARTIALLY_IMPLEMENTED | The safety flag exists (`BILLING_LIVE_ENABLED`, `assertPaymentSafety()`), and provider adapters refuse live checkout; there is no approval record tied to a charge, no operator gate on a real transaction and no charging code to gate | P21 |

## Administration

| ID | Capability | Status | Evidence | Milestone |
|---|---|---|---|---|
| AD-01 | Admin authentication and MFA | PARTIALLY_IMPLEMENTED | Operator entry requires an active reviewer grant covering an administrative area and is refused otherwise (`tests/db/admin-overview.test.ts`); enforcement defaults to `required` in production, a spent TOTP is refused, and irreversible actions need a step-up (`tests/db/mfa-step-up.test.ts`). Still open: no operator has enrolled (no `MFA_ENCRYPTION_KEY`) and there is no separate administrative session policy | P21 |
| AD-02 | Opportunity management UI | IMPLEMENTED | `/review` lists candidates by subject type and links to `/review/[subjectType]/[id]`; no browser test covers it | P15 |
| AD-03 | Source verification console | IMPLEMENTED | Source review and governance remain CLI (`npm run source:govern`) plus the review detail page; no dedicated source console | P15 |
| AD-04 | User & organisation management | IMPLEMENTED | `/admin/organisations` support list (no member personal data) and `/organisation/**` self-service with invitations, members, reports, audit and settings; no user impersonation or edit path | P15 |
| AD-05 | Application readiness oversight | TESTED | `/admin/readiness` + `POST /api/v1/admin/readiness/[claimId]/decision`; reason required, self-review refused, one decision per claim, audited (`tests/db/readiness-review.test.ts`, 6 tests) | P15 |
| AD-06 | Subscription management | TESTED | `/admin/commercial` + `/api/v1/admin/prices*` and `/api/v1/admin/subscriptions`; price approval, retirement and subscription lifecycle covered by commercial tests | P15 |
| AD-07 | Marketing oversight | NOT_IMPLEMENTED | No marketing tools | P16 |
| AD-08 | Audit log viewer | TESTED | `/admin/audit` and `/api/v1/admin/audit` with filters, cursor pagination and CSV export; organisation and platform trails are separate gates, export needs `data.export`, metadata redacted (`tests/db/audit-read.test.ts`, `tests/unit/audit-filters.test.ts`) | P15 |
| AD-09 | Geographic expansion controls | NOT_IMPLEMENTED | No code | P20 |
| AD-10 | Platform configuration / feature flags | PARTIALLY_IMPLEMENTED | `/admin/integrations` records provider state, tests and production approval; no general feature-flag system | P15 |
| AD-11 | Security monitoring dashboard | PARTIALLY_IMPLEMENTED | `/admin/security` reports posture facts and integration health from stored state; no event feed, alerting or anomaly detection | P15/P17 |
| AD-12 | Organisation invitations with hashed tokens | TESTED | SHA-256 token hash with expiry and rotation; single-use acceptance; owner invitations refused; `organisation:manage_members` required (`tests/db/organisation-invitations.test.ts`, 9 tests) | P15 |
| AD-13 | Integration registry and connection tests | TESTED | Catalogue in code, recorded state in `integration_records`; saved configuration is `PENDING_VERIFICATION`, `CONNECTED` only after a passing test, failure recorded as `DEGRADED` with a category, missing credential downgrades, production approval recorded (`tests/db/integration-registry.test.ts`, 11 tests) | P15 |
| AD-14 | AI provider console | TESTED | `/admin/intelligence` (permission `platform.operate`) reports configured state, model, prompt version, window spend, suggestion quality and recent failures from recorded calls, and offers one real provider test that records its outcome. Without a key the page and `POST /api/v1/admin/intelligence/test` both report `NOT_CONFIGURED` (503) and the button is disabled. Browser-observed locally with a real session; no live provider call (Y-08, Y-10) | P19.3a |

## Growth, quality and operations

| ID | Capability | Status | Evidence | Milestone |
|---|---|---|---|---|
| G-01 | Marketing site / landing pages | TESTED | Eleven public routes: home, about, how it works, who we serve, seven `/for-*` pathways, opportunities (empty state), contact, three legal drafts; 41 browser tests cover rendering, content and links (H-01, H-09) | P03 |
| G-02 | SEO (metadata, sitemap, robots, Open Graph image) | TESTED | Canonical + Open Graph + Twitter metadata per page, sitemap and robots routes, generated 1200×630 image, `/status` noindex; unit and browser assertions (H-02, H-03) | P03 |
| G-03 | Analytics with consent gate | NOT_IMPLEMENTED | No analytics code | P16 |
| G-04 | Product event schema | NOT_IMPLEMENTED | No code | P16 |
| G-05 | Accessibility conformance (WCAG 2.2 AA) | PARTIALLY_IMPLEMENTED | `tests/e2e/accessibility.spec.ts` (10 checks) and `tests/e2e/accessibility-gate.spec.ts` (7 checks) cover single `h1`, heading order, skip link, focus visibility, labels, live regions, mobile menu keyboard operation, measured colour contrast (4.5:1) on public and signed-in pages, 200% text reflow, 24×24 px touch targets and keyboard operation of the age gate. Two real defects were fixed: a 2.2:1 danger button and a header that forced horizontal scrolling at 200% text (AD-05, AD-06). No screen-reader session and no reduced-motion check yet | P19 |
| G-06 | Responsive behaviour verification | TESTED | `tests/e2e/responsive.spec.ts` visits seven public routes at 360, 390, 430, 768, 1024, 1280 and 1440 px (49 checks): every page must keep a visible `h1` and must not exceed the viewport width. The matrix found a real defect — the desktop header overflowed between 1024 and 1279 px (1142 px wide at 1024) — and the header now switches at `xl`. Visual review, zoom and text-scaling remain untested (AC-08) | P19 |
| G-07 | Automated unit/integration test suite | TESTED | 1200 tests across 111 files pass locally, including the PostgreSQL suites (AD-10) | P02 onward |
| G-08 | Browser end-to-end tests | TESTED | 137 Playwright journeys against a production build, including signed-in administration, organisation workspaces, tenant isolation, privacy export and erasure, the registration age gate, the accessibility gate and the seven-width responsive matrix. Fixture accounts come from `npm run e2e:accounts`, which refuses to run without `E2E_FIXTURES_ALLOWED=1` or in production (AC-09) | P03 onward |
| G-09 | Rate limiting and abuse protection | PARTIALLY_IMPLEMENTED | Every `/api/v1` route enforces a named limit (3–300 per window, mostly 30–120), auth routes have their own tighter limits, and the ULTRON feed limits per credential. `RATE_LIMIT_BACKEND=postgres` makes counters shared and durable; the default is still `memory`, which the readiness report marks `NOT_CONFIGURED` (AD-03) | P17 |
| G-10 | Audit logging infrastructure | TESTED | Append-only `audit_events` written in the same transaction as each change, with metadata minimisation on read; organisation and platform read gates are separate (`tests/db/audit-read.test.ts`, `tests/db/repositories.test.ts`) | P04 |
| G-11 | Data protection compliance (NDPA, UK GDPR) | PARTIALLY_IMPLEMENTED | Preliminary privacy, cookie and terms drafts, now describing what the build actually does (accounts exist, one essential session cookie, 18+ gate, export and erasure). `docs/privacy/DATA_PROTECTION_PACKAGE.md` records purposes, processors and retention categories; expired tokens and sessions are purged by `scripts/retention-run.ts --execute`. No DPIA, no NDPC/ICO registration and no reviewed policy yet (AD-07) | P17/P20 |
| G-12 | Deployment environments and release process | NOT_IMPLEMENTED | No CI/CD, no hosting config | P02 |
| G-13 | Runbooks and incident response | NOT_IMPLEMENTED | No docs | P18 |

## Capabilities that are BLOCKED (not buildable yet)

| ID | Capability | Blocking dependency |
|---|---|---|
| B-01 | Any implementation | ADR-001 stack approval (audit §10.3 B1) |
| B-02 | Freebuff programme preservation | Source specification not located (B2) |
| B-03 | Repository hardening | Visibility and licence decisions (B3, B4) |
| B-04 | Market/currency configuration | Market order confirmation (B5) |
| B-05 | Data-protection programme | Entity, DPO and DPIA decisions (B6) |
| B-06 | Staging deployment | Hosting and provider accounts (B7) |
| B-07 | AI-assisted discovery | Scope decision (B8) |
| B-08 | Live payments | Legal + provider + operational readiness (P21 gate) |

## Preservation notes

- **Frontend:** P02 added a functional shell (home, status, header/footer, error and not-found pages) with no design consolidation. Comprehensive responsive, accessibility and visual work remains at P19; P02's browser tests only assert no horizontal overflow at three widths and basic semantics.
- **E.V. / ULTRON:** untouched. Verified by repository scope; only the CARAVAN working tree was written to.
- **Data:** none existed, so none was deleted, migrated or altered.

## Core data model (P04)

| ID | Capability | Status | Evidence | Milestone |
|---|---|---|---|---|
| M-01 | Canonical relational schema | TESTED | 30 tables across geography, reference vocabularies, identity, organisations, providers, opportunities, evidence, eligibility, documents, applications and audit; `tests/db/schema.test.ts` asserts the exact inventory (I-01) | P04 |
| M-02 | Enumerated domain vocabularies | TESTED | 21 PostgreSQL enums with TypeScript unions; enum value sets asserted for opportunity, evidence and membership status (I-01) | P04 |
| M-03 | Money representation | TESTED | `bigint` minor units + ISO 4217 code; check constraints reject negative, inverted and >10^15 amounts and amounts without a currency (I-02) | P04 |
| M-04 | Geography reference data | TESTED | 2 countries, 41 regions (36 Nigerian states + FCT, 4 UK nations), 4 currencies; no cities seeded; idempotent seed (I-03) | P04 |
| M-05 | Opportunity lifecycle state machine | TESTED | Repository transition map plus history table; check constraint rejects automated `verified`/`published` rows (I-04). P06 adds the service-level transition path and audit events (L-02) | P04 |
| M-06 | Publication evidence gate | TESTED | Trigger refuses `published` without `published_at` and an accepted `opportunity_sources` row; exercised at database and repository level (I-05) | P04 |
| M-07 | Append-only audit trail | TESTED | `audit_events` with triggers rejecting `UPDATE`/`DELETE`; metadata key screening rejects credentials (I-06) | P04 |
| M-08 | Structured eligibility criteria | TESTED | `eligibility_criteria` with payload-matches-type check, requirement vocabulary (required/preferred/excluded/unknown) and ordered replacement (I-07) | P04 |
| M-09 | Document metadata with private storage keys | TESTED | `documents` with single-owner check; metadata projection never selects `storage_key`; soft delete hides records. No file bytes, no upload, no scanning (I-08) | P04 / P11 |
| M-10 | Application records and status history | TESTED | `applications` one per owner per opportunity; history appended on create and transition; submission timestamp rules (I-09) | P04 |
| M-11 | Typed repositories | TESTED | `src/modules/database/repositories/*` — plain functions taking the database as first argument; covered by 33 repository tests (I-10) | P04 |
| M-12 | Multi-tenant read isolation | PARTIALLY_IMPLEMENTED | Application-layer checks: documents and applications resolve ownership or membership, foreign ids return 404, and cross-account database tests pass (J-10). Row-level security is not enabled | P11, P17 |

## Opportunity registry and verification security (P06, P06-1)

Evidence: `CARAVAN_VERIFICATION_LEDGER.md` §L and §M. Rows here describe what the registry can be
trusted to do today; the operator surface that would use them does not exist until P15.

| ID | Capability | Status | Evidence | Milestone |
|---|---|---|---|---|
| V-01 | Opportunity registry CRUD (create, update, classify) with a DRAFT-only write path | TESTED | `createOpportunity` and `updateOpportunity` require an internal context; classification sets are replaced transactionally; a new listing is refused for an archived provider (M-06) | P06 |
| V-02 | Lifecycle state machine with audit events | TESTED | `ALLOWED_TRANSITIONS` rejects skips and moves out of terminal states with `CONFLICT`; each transition appends history and an audit event; the P04 trigger still blocks publication without accepted evidence (L-02) | P06 |
| V-03 | Funding-provider registry with duplicate detection that never merges | TESTED | Normalised name must equal the official name, duplicates are reported not merged, archive and reactivation are timestamped and idempotent (L-03, M-06) | P06 |
| V-04 | Source provenance with a human reviewer | TESTED | Sources are proposed, accepted or rejected; acceptance records the reviewer and requires evidence content; the reviewer must be a real, active, verified account (L-04, L-05, M-02) | P06 |
| V-05 | Internal-only access to evidence | TESTED | `listSources`, `listSourceChecks` and `listEvidenceClaims` require an internal context at every status; the public projection exposes url, title, type and last-checked date only (M-05) | P06-1 |
| V-06 | Unforgeable internal context | TESTED | `SystemContext` carries a symbol brand that JSON cannot carry; a JSON-shaped forgery is refused with `NOT_FOUND` (M-03) | P06-1 |
| V-07 | Purpose separation between admin console and background jobs | TESTED | Accepting or rejecting a source demands `admin_console`; a `background_job` context is refused (M-04) | P06-1 |
| V-08 | Public catalogue: published-only reads with search, filters and honest empty states | VERIFIED | `/opportunities` and `/opportunities/[slug]` render published records only; filters round-trip through the URL; a failed read shows an unavailable callout rather than an empty catalogue (L-06…L-09, M-09) | P06 |
| V-09 | Public detail provenance (funder, amount, availability, required documents, sources with check date) | VERIFIED | Rendered in a production build with a synthetic fixture and exercised by Playwright (L-07, L-08) | P06 |
| V-09a | Funding stated as several figures, each quoted with the sentence it came from | TESTED | `opportunity_funding_amounts` keeps kind, currency, beneficiary and wording per figure; `sentenceAround`/`locateExcerpt` and `opportunity_evidence.excerpt_*` cite the sentence; 11 unit tests cover qualifiers, wording and offsets (S-06) | P12.5 |
| V-09b | Required-document requirements per applicant type, with provenance | TESTED | `opportunity_required_documents` carries label, description, applicant type, formats and a `verificationRequired` flag; the public detail page renders them under the opportunity (S-07) | P12.5 |
| V-10 | Operator console for review, verification and publication | PARTIALLY_IMPLEMENTED | `/review` provides a queue and a record screen with verification, publication and lifecycle actions; reviewer authority is granted by CLI, and there is no general admin console (O-05, O-06) | P08, P15 |

## Discovery and ingestion (P07)

Evidence: `CARAVAN_VERIFICATION_LEDGER.md` §N. Rows here describe the engine only. There is no
admin or reviewer screen, no hosted scheduler and no partner adapter; nothing in this section has
been exercised against a live funder page.

| ID | Capability | Status | Evidence | Milestone |
|---|---|---|---|---|
| D-01 | Source registry with a per-source domain allow-list | TESTED | `discovery_sources` (18 columns, 3 indexes, FK) with a base-URL-inside-allow-list check; registration requires `admin_console` and the discovery context is refused (N-02, N-12) | P07 |
| D-02 | Curated CSV/JSON import (draft-only) | TESTED | `importCuratedOpportunities` validates each row, reuses the candidate/draft path and records `curated_import`; a bad row fails alone and the run is `partial` (N-09) | P07 |
| D-03 | SSRF-safe retrieval | TESTED | HTTPS only, credentials and non-default ports refused, per-hop validation, resolved address pinned, loopback/private/link-local/CGNAT/metadata blocked, redirect re-validation (N-04) | P07 |
| D-04 | robots.txt and bounded retry policy | TESTED | `parseRobots`/`isPathAllowed`; 5xx retried with backoff, 4xx returned; body and timeout caps (N-05) | P07 |
| D-05 | RSS/Atom/JSON Feed connector | TESTED | Relative links resolved, CDATA and HTML summaries stripped, malformed feed rejected (N-06) | P07 |
| D-06 | HTML listing and single-page connectors | TESTED | Programme-looking links only; script/style/template/iframe discarded (N-06) | P07 |
| D-07 | Bounded XML/sitemap reader | TESTED | Hand-written tokenizer; no DTD, no external entities; unclosed or multi-root documents rejected (N-06) | P07 |
| D-08 | Deterministic extraction with explicit uncertainty | TESTED | `found`/`ambiguous`/`invalid`/`not_stated`; no currency inference; slash-date ambiguity rejected; unlabelled dates ignored (N-07) | P07 |
| D-09 | Prompt-injection resistance | TESTED | Instruction-like page text sets `suspiciousInstruction` and a warning; extraction and capabilities are unchanged; page text has no instruction channel (N-08) | P07 |
| D-10 | Candidate persistence with provenance | TESTED | One row per `(source, canonical_url)`; original and canonical URL, HTTP status, content hash, extraction, excerpt, method, run id, first/last seen (N-03) | P07 |
| D-11 | Append-only change detection | TESTED | Field-level diff; previous and current values stored; `UPDATE`/`DELETE` rejected with SQLSTATE 55000 (N-10) | P07 |
| D-12 | Duplicate assessment with a review queue | TESTED | Canonical URL, provider+title, application URL, title similarity bands, provider-only `related`; matches start `pending_review` and only an admin can resolve (N-11, N-12) | P07 |
| D-13 | Draft-only ingestion | TESTED | Discovery creates an unverified provider, a `draft`, a `pending` source and `pending` claims; it cannot accept, verify, publish, update or read evidence (N-12) | P07 |
| D-14 | Run and error logs | TESTED | `discovery_runs` with counts and status; `discovery_run_errors` append-only; one live run per source enforced transactionally; stale runs reaped (N-13) | P07 |
| D-15 | Scheduler orchestration | TESTED | `runDueSources` reaps stale runs, selects due sources and tolerates a lost claim; invoked by CLI and by `/api/cron/discovery` (ledger §AB), not by a hosted cron in this environment (N-13) | P07 |
| D-16 | Partner/API adapter interface | TESTED | `OpportunitySourceAdapter` + registry, with a documented rule that an adapter may not fetch or bypass the allow-list; registry is empty (N-14) | P07 |
| D-17 | Partner adapter for a named funder | NOT_IMPLEMENTED | No adapter is registered; requires a documented endpoint and partner permission (B-08) | P08+ |
| D-18 | Reviewer/admin console for candidates and duplicates | TESTED | `/review/candidate/[id]` shows provenance, matches, changes and decisions, and records candidate decisions and duplicate resolutions; no bulk tools and no general admin console (O-06, O-10) | P08 |
| D-19 | Candidate notifications | NOT_IMPLEMENTED | No email or in-app notification on a new candidate or duplicate | P12 |
| D-20 | AI-assisted extraction | NOT_IMPLEMENTED | Deliberately absent; any future model output would remain a candidate with a status | P08+ |
| D-21 | JavaScript-rendered page support | NOT_IMPLEMENTED | No headless browser; such pages simply yield no candidate and a recorded warning | P08+ |
| D-22 | Recursive crawling | NOT_IMPLEMENTED | Deliberately absent; only programme-like links from a registered page are followed | P08+ |
| D-23 | Automatic staleness downgrade of published records | PARTIALLY_IMPLEMENTED | Drift is detected and recorded per candidate, but nothing demotes or re-checks a published opportunity automatically (N-10) | P08 |
| D-24 | Committed opportunity register imported as its own source | VERIFIED | `governance/opportunity-register.json` (9 rows, official URLs only) imported through source `caravan-curated-register`; 9 extracted, 3 duplicate matches, 6 drafts, each with 6–10 evidence claims (W-26…W-30) | P19.3 |
| D-25 | Evidence gate between discovery and the review queue | VERIFIED | `npm run register:submit` requires a cited source, `provider_identity` and `programme_purpose` claims, an availability claim (or a stated deadline rule) and no unresolved duplicate match; 13 of 20 drafts queued, 7 held (W-31, W-32) | P19.3 |
| D-26 | ULTRON read-only catalogue feed | TESTED | `GET /api/v1/integrations/ultron/opportunities`: service credential, `opportunities.read` scope, per-credential rate limit, audited reads, published rows only with a fixed field list (W-33, W-34) | P19.3 |
| E-01 | Financial instrument taxonomy and derivation | TESTED | 10 instruments; `deriveInstrument` maps an opportunity type plus a funding structure to one instrument; `checkInstrumentConsistency` flags a repayable structure labelled as a grant; `published_without_instrument` is a data-quality code (Q-1) | P09 |
| E-02 | Weighted full-text search over published opportunities | TESTED | `search_vector` with title/summary/description/provider weights, GIN index, `websearch_to_tsquery` plus trigram fallback; only `published` rows are visible (Q-2, Q-3) | P09 |
| E-03 | Keyword search filters, not just ranks | TESTED | A query is a predicate (FTS, title ILIKE, provider ILIKE, trigram similarity); a query with SQL metacharacters or `%` returns 0 rather than everything (Q-3) | P09 |
| E-04 | Facets and explicit pagination metadata | TESTED | Facet counts per category, instrument, country and applicant type; `page`, `pageCount`, `total`, `hasNext`, `hasPrevious`; page past the end returns `[]` (Q-4, Q-5) | P09 |
| E-05 | Instrument filter on the public catalogue | IMPLEMENTED | `getCatalogue({ financialInstrument })` and one added `<select>` on `/opportunities`; server-tested, not browser-verified (Q-6) | P09 |
| E-06 | Individual and organisation eligibility profiles | TESTED | One profile per owner, individual or organisation; applicant type, country, region, city, sector, stage, size, education, professional category, year, registration status, funding objectives, sectors; `fieldStates` records provenance per field (Q-9) | P10 |
| E-07 | Immutable profile versions | TESTED | Every save increments `version` and appends a snapshot; `getProfileVersion` reads any historical version; an assessment pins the version it used (Q-9, Q-15) | P10 |
| E-08 | Profile completeness and confirmation rules | TESTED | `complete`/`in_progress`/`empty`; a field marked `confirmed` without a value is refused (Q-10) | P10 |
| E-09 | Profile access control | TESTED | Owner-only for individuals; organisation profiles require an active membership with `organisation:edit`; a viewer is refused; another user reads `null` (Q-11, Q-12) | P10 |
| E-10 | Deterministic eligibility engine | TESTED | Pure `assessEligibility`; four outcomes; mandatory failure beats a preference; an exclusion inverts a match; `ENGINE_VERSION` recorded with each result (Q-7) | P10 |
| E-11 | Persisted, explainable assessments | TESTED | One row per criterion with requirement, observed value, result and explanation; per-outcome counts; SHA-256 `inputHash`; identical input returns the same stored row (Q-13, Q-14) | P10 |
| E-12 | Assessment scoping and publication gate | TESTED | An unpublished opportunity is `NOT_FOUND`; another user cannot read an assessment; only the actor's own assessments are listed (Q-16, Q-17) | P10 |
| E-13 | Public v1 API | TESTED | `GET /api/v1/opportunities`, `/opportunities/[slug]`, `/reference`; authenticated `GET|PUT /api/v1/profiles`, `POST /api/v1/assessments`, `GET /api/v1/assessments/[id]`, `GET /api/v1/review/opportunities/[id]/inspection` (Q-18 … Q-20, Q-27) | P09/P10 |
| E-14 | Reviewer inspection view | TESTED | `requireReviewer` gates the inspection endpoint; the payload exposes provenance, criteria and history, never applicant data (Q-18) | P10 |
| E-15 | Data-quality codes for the new taxonomy | TESTED | `published_without_instrument`, `legacy_generic_category`, `duplicate_source_url` (over `coalesce(canonical_url, source_url)`) | P09 |
| E-16 | Nigerian funding source registry (seed) | TESTED | 10 institutions with official https URLs, registered `paused` with `reliability: unknown`; idempotent; system-only; no opportunity is created (Q-21 … Q-24) | P09 |
| E-17 | Crawling of the seeded Nigerian sources | NOT_IMPLEMENTED | Sources are inert by design until an operator reviews each domain and activates it; no run has been executed (Q-22) | P09+ |
| E-18 | Document upload and notifications | NOT_IMPLEMENTED | The application record exists (A-01 … A-02g) but there is no upload endpoint or storage driver and no notification channel | P16, P17 |
| E-19 | Plans, entitlements and payments | NOT_IMPLEMENTED | Only key-prefix mode detection exists; no checkout, webhook or subscription table | P13, P14 |
| E-20 | Admin console | PARTIALLY_IMPLEMENTED | Review queue and candidate screens exist; no surface for opportunities, users, sources, plans or configuration | P15 |

## Source governance and real discovery (P11)

| ID | Capability | Status | Evidence | Stage |
|---|---|---|---|---|
| F-01 | Source lifecycle with a legal-transition table and named blockers | TESTED | `src/modules/discovery/governance/lifecycle.ts`; R-1 … R-8 | P11 |
| F-02 | Append-only source decision record with reviewer, reason and evidence URL | TESTED | `discovery_source_reviews` + trigger; R-5, R-9 | P11 |
| F-03 | Compliance gate: activation requires permitted terms and robots reviews | TESTED | `activationBlockers`; R-4 | P11 |
| F-04 | Documented reliability heuristic with reasons and limitations | TESTED | `governance/reliability.ts`; R-14 … R-18 | P11 |
| F-05 | Operational health tracking, separate from reliability and lifecycle | TESTED | `governance/health.ts`; R-10 … R-13 | P11 |
| F-06 | Connector registry with versioned descriptors, config schemas and access policy | TESTED | `connectors/registry.ts`; R-19 … R-23 | P11 |
| F-07 | Run-level provenance: connector id and version on every execution | TESTED | `discovery_runs` columns; R-24 | P11 |
| F-08 | Reviewer APIs for sources, health, executions, duplicates, evidence and changes | PARTIALLY_IMPLEMENTED | Routes exist and the unauthenticated refusal is tested (R-25); reviewer-authorised browser tests are absent | P11 |
| F-09 | Scheduled crawling of active sources | PARTIALLY_IMPLEMENTED | `listDueSources` works and its date-binding defect is fixed (R-D1); `/api/cron/discovery` runs due sources on demand from a scheduler and the console reports due/overdue counts (ledger §AB); no hosted cron is provisioned in this environment | P11, P18 |
| F-10 | Partner API / private feed connectors | NOT_IMPLEMENTED | Declared `planned` in the registry and refused by validation (R-21) | P12 |
| F-11 | Live crawl of Nigerian institutions | PARTIALLY_IMPLEMENTED | One source (`lagos-state-employment-trust-fund`) reviewed, activated and retrieved once from the live web, producing a draft (P12-06 … P12-09). Nine further sources are seeded and `paused`; no scheduler runs | P12 |
| F-12 | Instrument filter verified in a browser | VERIFIED | `tests/e2e/opportunities-instrument.spec.ts`, 8 tests; R-26 | P11 |
| F-13 | Change history surfaced to reviewers | PARTIALLY_IMPLEMENTED | `/review/opportunities/[id]/changes` returns status history and source checks; no UI consumes it yet | P11, P15 |
| F-14 | Compliance review recorded from the command line | VERIFIED | `scripts/source-govern.ts` (`list`, `seed`, `review`, `activate`, `deactivate`) calls `recordComplianceReview`; one transaction writes the finding, evidence URL, reviewer, review row and audit event (P12-03) | P12 |
| F-15 | `robots.txt` crawl-delay honoured | TESTED | `parseRobots` returns `{ rules, crawlDelayMs }`; P12-05 | P12 |
| F-16 | Reviewer sees provenance, field coverage and evidence age on one screen | VERIFIED | review detail page renders the three sections ahead of the evidence list (P12-10, P12-11); permanent browser test still owed | P12 |
| F-17 | SSRF-safe client reaches real publishers | VERIFIED | pinned-address `lookup` fixed for Node's dual-stack address request; live HTTPS retrieval returned HTTP 200 with a 34,852-byte body (P12-06, P12-D1) | P12 |

## Final hardening, security and launch readiness (Prompt 10)

| ID | Capability | Status | Evidence | Stage |
|----|------------|--------|----------|-------|
| F-18 | Second factor (TOTP) with encrypted secrets at rest | TESTED | `src/modules/security/totp.ts`, `src/modules/security/mfa.ts`; `tests/unit/totp.test.ts`, `tests/db/mfa.test.ts` (8 tests); secrets stored as AES-256-GCM ciphertext, recovery codes as Argon2 hashes shown once | Prompt 10 |
| F-19 | Recovery codes and operator-assisted reset | TESTED | `tests/db/mfa.test.ts` › recovery code is single-use; `scripts/mfa-reset.ts` clears secret and codes and writes an audit event | Prompt 10 |
| F-20 | `/account/security` self-service page | VERIFIED | Build lists `/account/security`; `tests/e2e/security.spec.ts` › signed-out redirect to `/login?next=/account/security` | Prompt 10 |
| F-21 | MFA API refuses unauthenticated and cross-site callers | VERIFIED | `tests/e2e/security.spec.ts` › 401 `UNAUTHORIZED`; cross-site enrolment 401/403; `tests/api/mfa.test.ts` | Prompt 10 |
| F-22 | Shared rate-limit store with hashed bucket keys | TESTED | `src/modules/security/rate-limit-postgres.ts`; `tests/db/rate-limit-postgres.test.ts` (4 tests); only SHA-256 digests are stored | Prompt 10 |
| F-23 | Fail-closed behaviour for sensitive buckets | TESTED | `tests/unit/rate-limit-policies.test.ts`; `RATE_LIMIT_FAIL_MODE` documented in `.env.example` and `docs/SECURITY.md` | Prompt 10 |
| F-24 | Retention runs with dry-run, per-category counts and a record per run | TESTED | `src/modules/retention/service.ts`, `scripts/retention-run.ts`; `tests/db/retention.test.ts` (6 tests) | Prompt 10 |
| F-25 | Readiness reports security subsystems honestly | VERIFIED | `checks.rateLimit`, `checks.mfa`, `checks.scheduler` in `GET /api/health/ready`; `/status` rows; `tests/unit/health.test.ts`, `tests/e2e/security.spec.ts` (6 tests) | Prompt 10 |
| F-26 | Scheduled execution of retention and discovery jobs | PARTIALLY_IMPLEMENTED | Discovery has a scheduler entry point (`/api/cron/discovery`, ledger §AB); retention is still manual (`retention:run`); `checks.scheduler` reports `NOT_CONFIGURED` until a scheduler credential is deployed | P18 |
| F-27 | Second factor enforced for privileged accounts | PARTIALLY_IMPLEMENTED | `MFA_ENFORCEMENT=required` exists and is reported by readiness; no operator has enrolled because no production key is set | P17 |

## Global discovery registry and AI review intelligence (Prompt 11)

| ID | Capability | Status | Evidence | Stage |
|---|---|---|---|---|
| F-28 | Registry of 41 sources across 15 countries plus global programmes, each with an allow-list and lifecycle status | IMPLEMENTED | `select country_code, status, count(*) from discovery_sources` → 30 `discovered`, 9 `paused`, 2 `active` (V-01) | Prompt 11 |
| F-29 | AI extraction that discards any claim whose quote is not in the document | TESTED | `src/modules/intelligence/gemini/analyse.ts` `verifyClaims`; `tests/unit/intelligence-gemini.test.ts` (V-03) | Prompt 11 |
| F-30 | Per-call AI audit trail (`ai_invocations`, `ai_suggestions`) with model, latency, outcome and dropped claims | TESTED | migration `0026_ai_intelligence.sql`; `src/modules/intelligence/repository.ts`; `tests/db` inventory (V-02) | Prompt 11 |
| F-31 | AI suggestions reach a reviewer only; nothing publishes automatically | IMPLEMENTED | `analyseSourceForReviewer` returns claims; no write to `opportunities` or `verification_status` (V-04) | Prompt 11 |
| F-32 | Failed and abandoned runs are recorded, and an abandoned run is reclaimed | TESTED | `runSource` error path; `startRun` stale-run reclaim; `tests/db/discovery.test.ts` (2 tests) (V-05 … V-07) | Prompt 11 |
| F-33 | End-to-end pilot against a live government publisher | VERIFIED | `find-a-grant-uk`: 5 retrieved, 5 extracted, 3 drafts, 0 failed (V-13) | Prompt 11 |
| F-34 | Label-aware opening and closing dates with plausible-year bounds | VERIFIED | `extractNearCue` reads forward from the label; live CEF page yields `2017-03-08` / `2035-03-31` (V-09, V-10) | Prompt 11 |
| F-35 | Constraint-safe slugs for long publisher titles | TESTED | `slugWithSuffix`; regression test asserts `^[a-z0-9]+(?:-[a-z0-9]+)*$` (V-11) | Prompt 11 |
| F-36 | Listing-page navigation excluded from candidate documents | TESTED | `connectors/index.ts`; `tests/unit/discovery-connectors.test.ts` 14 tests (V-08) | Prompt 11 |
| F-37 | Title rules that drop the site suffix, strip an `h1` caption and refuse a chrome-only page | TESTED | `titleField` and `parseHtml`/`pickTitle`; `tests/unit/discovery-extraction.test.ts`, `tests/unit/discovery-parsers.test.ts`; live pages yield `Connect Fund`, `Healthy Soils and Water…` (W-01, W-02, W-08) | P19.1a | P19.2 |
| F-38 | Live Gemini call in this environment | BLOCKED | no `GEMINI_API_KEY`; only the injected-analyser path is tested (V-L5) | P19.3 |
| F-39 | Governance review and activation of the registry's sources | PARTIALLY_IMPLEMENTED | 4 of 36 sources are `active` (`find-a-grant-uk`, `gov-uk-innovation-funding`, `lagos-state-employment-trust-fund`, `bank-of-industry`); 1 `blocked` (SMEDAN, defaced robots file), 1 `retired` (NEPC, terms prohibit republication), 2 `under_review` (NITDA, TETFund), the rest `discovered`/`paused`; each decision carries a review row, evidence URL and audit event (W-16, W-18) | P19.1 |
| F-40 | Labelled funding type outranks the keyword scan | TESTED | `classifyLabelledFundingType` runs before the keyword list; IFS drafts typed `grant`/`grant` (W-03) | P19.1a |
| F-41 | Listing links outside the source's allow-list are refused before retrieval and counted as rejections | VERIFIED | `isHostAllowed` filter in `runSource`; `discovery_runs.rejected_count`; live IFS run `rejectedCount = 1`, `failedCount = 0` (W-06, W-07) | P19.1a |
| F-42 | Existing drafts can be re-derived from their live page without publishing | VERIFIED | `scripts/draft-remediate.ts` (`npm run drafts:remediate`); 8 drafts re-derived, all still `draft` (W-10) | P19.1a |
| F-43 | Multi-tier award amounts are modelled, so a tiered programme can carry more than one figure | TESTED | `funding.tiers` in the extraction, written as one row per tier per figure with the publisher's label and per-unit qualifier; LSETF records 3 tiers / 6 figures (W-21, W-22). Existing drafts are not re-derived (P19.2b) | P19.2 |
| F-44 | A per-unit rate (per hectare, per employee) is not stored as the award | TESTED | `isUnitRateContext` in `normalisation/money.ts`; `tests/unit/discovery-extraction.test.ts`; EWCO re-derived with no amount (W-13) | P19.1a |
| F-45 | Source governance decisions are reproducible from a committed manifest | VERIFIED | `governance/source-governance.manifest.json` + `npm run source:manifest -- plan/apply`; clean database replayed to exactly 4 `active`, 25 review rows, 25 audit events, no other source touched (W-17) | P19.1 |
| F-46 | A run fetches the approved listing page, not the publisher's home page | TESTED | `runSource` uses `opportunities_url ?? base_url` and checks it against the allow-list; `tests/db/discovery.test.ts` › "fetches the approved listing URL…" and "refuses a listing URL outside the allow-list" (W-19) | P19.1 |
| F-47 | Nigerian sources retrieve and extract end to end | VERIFIED | live runs: `bank-of-industry` 3/3/3 drafts, `lagos-state-employment-trust-fund` 1/1/1 draft, 0 failed, 0 rejected (W-18) | P19.1 |
| F-48 | Nigerian publisher pages yield a usable summary and award | VERIFIED | publisher rules for LSETF and BOI: LSETF `programme`, quality 0.94, title "MSME Loan Programme"; BOI Adaptation Fund `programme`, quality 0.94, closes 2026-12-15; live runs 1 draft each, 0 failed (W-21, W-23) | P19.2 |
| F-49 | A publisher rule may name hub paths, which are refused instead of drafted as one opportunity | TESTED | `hubUrlPatterns` → `classifyPageType` returns `listing`; BOI `/who-we-serve/msmes/` refused with `page_type_listing`; `tests/unit/discovery-publishers.test.ts`, `tests/db/discovery-publishers.test.ts` (W-24) | P19.2 |
| F-50 | Instrument evidence is clamped to the stored extraction's 400-character cap | TESTED | `sentenceAround` in `classification/instruments.ts`; a live LSETF run failed with `too_big` before the clamp and succeeds after it (W-22) | P19.2 |

## Global platform capability rows (Stage 0, 2026-12-05)

Rows added when the Global Funding Platform master prompt was baselined at `48efc0e`. They record
the position before any Stage 1 work; later stages revise them.

| ID | Capability | Status | Evidence | Milestone |
|---|---|---|---|---|
| GP-01 | Nigeria-first source pack covering federal programmes, DFIs, banks, state funds and export agencies | PARTIALLY_IMPLEMENTED | `discovery/nigeria-sources.ts` holds 10 sources: BOI, DBO, NIRSAL, TETFund, NITDA, SMEDAN, LSETF, NEPC, Bank of Agriculture, AfDB Nigeria. 4 active, 1 blocked (SMEDAN robots defaced), 1 retired (NEPC terms), 2 under review, 2 discovered. Live runs produced drafts from BOI and LSETF (F-47) | Stage 2 |
| GP-02 | State-level coverage beyond Lagos | NOT_IMPLEMENTED | Only `lagos-state-employment-trust-fund` is registered | Stage 2 |
| GP-03 | African expansion country packs (Ghana, Kenya, South Africa, Rwanda, Uganda, Egypt) | NOT_IMPLEMENTED | No sources registered for any of these countries; `countries` reference table is present | Stage 6 |
| GP-04 | Global source registry | PARTIALLY_IMPLEMENTED | 32 official URLs across GB, US, CA, AU, NZ, SG, JP, KR, IN, MX, CL, SA plus AfDB, ADB, EU and World Bank; most are `discovered` and inert by design | Stage 6 |
| GP-05 | Instrument taxonomy breadth (concessional, VC, accelerator, sponsorship, donation, tax credit, export support, challenge fund, PPP, corporate supplier) | NOT_IMPLEMENTED | `financial_instrument` has 16 values and none of these; adding values is an enum migration | Stage 1 |
| GP-06 | Loan, equity, guarantee and tender are never presented as grants | TESTED | `funding_structure` and `funding_amount_kind` enums, instrument classification clamped to page evidence (F-40), amount checks in `opportunities` constraints | Stage 1 (re-verify after taxonomy change) |
| GP-07 | Exact money with ISO currencies and no silent conversion | TESTED | Minor-unit columns, currency FK, `commercial/money.ts` BigInt arithmetic; no exchange-rate table exists, so no conversion can be displayed | Stage 1 |
| GP-08 | Stored status lifecycle with SOURCE_VERIFIED / ELIGIBILITY_REVIEW distinction | PARTIALLY_IMPLEMENTED | 9 statuses in `opportunity_status`; `closing_soon` is a search sort only | Stage 1 |
| GP-09 | Field-level provenance on the opportunity detail page | PARTIALLY_IMPLEMENTED | Evidence tables record claim, source type and reviewer; the public detail page does not yet show per-field evidence | Stage 3 |
| GP-10 | Match explanation ("which rule you satisfy, which is unknown") | NOT_IMPLEMENTED | `assessment` returns an outcome; no per-criterion explanation is rendered | Stage 3 |
| GP-11 | Document upload and storage | NOT_IMPLEMENTED | No storage adapter; checklist items remain `blocked` until storage exists (`applications/checklist.ts`) | Stage 3 |
| GP-12 | AURIELA chat surface | NOT_IMPLEMENTED | No route, component, conversation model or retrieval layer | Stage 4 |
| GP-13 | Grounded retrieval with citations to opportunity records and official sources | NOT_IMPLEMENTED | Gemini is used only for admin discovery analysis with a fixed schema | Stage 4 |
| GP-14 | Assistant privacy, retention and deletion controls | NOT_IMPLEMENTED | Nothing to control yet | Stage 4 |
| GP-15 | Assistant rate limits and cost caps | PARTIALLY_IMPLEMENTED | `intelligence/budget.ts` enforces daily spend, request counts and token ceilings for discovery analysis; reusable but not wired to a chat surface | Stage 4 |
| GP-16 | Funder workspace and programme publishing | NOT_IMPLEMENTED | No funder role, programme model or verification of publishers | Stage 5 |
| GP-17 | Funder verification queue in admin | NOT_IMPLEMENTED | 12 admin pages exist; none handles funder verification | Stage 5 |
| GP-18 | Organisation roles for finance, legal/compliance, programme manager, contributor | NOT_IMPLEMENTED | `membership_role` has owner, administrator, member, viewer | Stage 5 |
| GP-19 | Corporate and public-sector workflows (business units, subsidiaries, procurement) | NOT_IMPLEMENTED | Organisation types exist; no workflow differs for them | Stage 5 |
| GP-20 | Data-quality metrics (stale rate, duplicate rate, coverage by country) | PARTIALLY_IMPLEMENTED | Discovery overview reports run statistics; no defined metric set with calculation rules | Stage 7 |
| GP-21 | Google Cloud hosting with managed PostgreSQL, object storage and scheduler | NOT_IMPLEMENTED | No GCP project, no Cloudflare zone, no deploy job in CI | Stage 7 |
| GP-22 | Staging and production separation with restore drill | NOT_IMPLEMENTED | `db:verify-restore` exists and has run locally only | Stage 7 |
| GP-23 | Scam and risk indicators on listings | NOT_IMPLEMENTED | No upfront-fee, impersonation or domain-age checks | Stage 3 |
| GP-24 | Threat model covering assistant, uploads and funder publishing | PARTIALLY_IMPLEMENTED | `docs/SECURITY.md` covers the current surfaces; the new surfaces are not modelled | Stage 8 |

Summary of these 24 rows: TESTED 3, PARTIALLY_IMPLEMENTED 8, NOT_IMPLEMENTED 13.
