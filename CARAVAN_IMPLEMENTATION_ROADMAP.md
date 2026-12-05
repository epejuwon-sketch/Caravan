# CARAVAN — Implementation Roadmap

| Field | Value |
|---|---|
| Document | CARAVAN_IMPLEMENTATION_ROADMAP.md |
| Baseline commit | `041943ae7f4ee060ec1ca39ee1985b4d95f97a96` |
| Baseline state | Empty repository (one 9-byte README) |
| Prepared | 2026-12-03 |
| Progress | P02, P03 and P04 complete locally (no deployment, no push) |
| Stage | Planning only — no milestone below has been started |

## How to use this roadmap

1. Each prompt is self-contained and can be handed to an agent or developer.
2. Prompts run in order. A prompt may not start until its dependencies meet their acceptance criteria.
3. Every prompt carries the twelve required fields: objective, features and modules, dependencies, files and systems affected, database changes, API changes, frontend changes, security requirements, automated tests, browser tests, acceptance criteria, and external dependencies/blockers.
4. Every prompt inherits the Definition of Done in §3.
5. Frontend work in P03–P18 is **functional only**: enough UI to exercise the capability, inside the established shell, with no redesign. Comprehensive consolidation, visual polish, responsive verification and accessibility remediation are confined to **P19**.

---

## 1. Stage map

| Stage | Prompts | Theme | Exit condition |
|---|---|---|---|
| 0 | P02 | Foundation and governance | CI green on a PR; preview deploy; health endpoint with database; repository hardened |
| 1 | P03–P05 | Shell, data model, identity | A user can sign up, create an organisation and see an empty workspace |
| 2 | P06–P08 | Opportunity integrity | A curated opportunity travels DISCOVERED → PUBLISHED with evidence and audit trail, then expires automatically |
| 3 | P09–P10 | Discovery UX and readiness | Published opportunities are searchable, filterable and scored against a profile |
| 4 | P11–P12 | Applications and notifications | Documents upload safely, isolated per tenant; reminders fire |
| 5 | P13–P14 | Commercial | Entitlements enforced; Paystack sandbox subscription works end to end in test mode |
| 6 | P15–P18 | Operations | Admin console with audit trail; consent-gated analytics; hardened, observable system |
| 7 | P19–P21 | Completion, expansion, launch | Accessible responsive product; UK market ready; signed launch gate |

## 2. Dependency graph

```
P02 ─┬─► P03 ──────────────┐
     ├─► P04 ─┬─► P05 ─┬──┴─► P06 ─► P07 ─► P08 ─► P09 ─► P10 ─► P11 ─► P12
     │        │        │                                   │
     │        │        └──────────────► P13 ─► P14 ◄───────┘
     │        └───────────────────────► P15 ◄── P08, P11, P13
     │                                   P16 ◄── P03, P09
     │                                   P17 ◄── P05, P11, P13, P14
     └────────────────────────────────► P18 ◄── P08, P12, P14
                                          P19 ◄── all user-facing stages
                                          P20 ◄── P08, P09, P13, P17
                                          P21 ◄── everything
```

Critical path: **P02 → P04 → P05 → P06 → P08 → P09 → P11 → P14 → P17 → P19 → P21.**

## 3. Definition of Done (applies to every prompt)

- Feature code merged through a pull request; `main` protected; CI green (lint, typecheck, unit, integration, build).
- New database changes are reversible migrations with a tested down-migration.
- Every new server-side mutation is authorised and audited.
- Unit and integration tests cover the happy path and the authorisation-failure path.
- Browser tests cover the user-facing flow, or the prompt records why there is none.
- No secret, key or credential is committed; `.env.example` updated.
- `CARAVAN_VERIFICATION_LEDGER.md` gains entries with command and observed output.
- `CARAVAN_CAPABILITY_REGISTER.md` statuses updated — never to VERIFIED without an exercised end-to-end run.
- Documentation updated describing the capability and its limits.
- Rollback path documented for anything that changes data or money.

---

## P02 — Foundation and Governance

> **Status: PARTIALLY DELIVERED (2026-12-03, branch `p02-foundation`).** The framework, configuration
> contract, database and migration harness, health endpoints, security headers, logging, auth
> boundary, payment safety gate, tooling and test suites are implemented and tested locally.
> Not delivered: any deployment (preview, staging, production), branch protection and repository
> security settings, and a CI run on GitHub. Evidence: `CARAVAN_VERIFICATION_LEDGER.md` §G.
> Actuals differ from the plan below: no `db/migrations/0000_baseline.sql` (Drizzle writes to
> `drizzle/`), health is split into liveness and readiness, and the baseline migration creates
> two infrastructure tables rather than being empty.

1. **Objective.** Create the smallest deployable, testable, governed foundation on an approved stack, so every later milestone inherits CI, environments, migrations and security hygiene.
2. **Features and modules.** Framework scaffold; environment contract; database connection; migration harness with one baseline migration; health endpoint; CI pipeline; governance files; ADR folder seeded with ADR-001.
3. **Dependencies.** Owner approval of ADR-001 (audit §10.3 B1); repository visibility and licence decisions (B3, B4).
4. **Files and systems likely affected.** `package.json`, `tsconfig.json`, framework config, `src/app/api/health/route.ts`, `drizzle.config.ts`, `db/migrations/0000_baseline.sql`, `.github/workflows/ci.yml`, `.env.example`, `.gitignore`, `LICENSE`, `SECURITY.md`, `CONTRIBUTING.md`, `docs/adr/0001-architecture.md`.
5. **Database changes.** Empty baseline migration only; migration runner wired; no product tables yet.
6. **API changes.** `GET /api/health` returning app version, commit SHA, database reachability and payment mode (`test` when unconfigured).
7. **Frontend changes.** Minimal root page rendering build metadata. No design work.
8. **Security requirements.** Secret scanning with push protection; dependency and container scanning; no secrets in the repository; least-privilege CI tokens; branch protection with required checks; documented key-rotation procedure.
9. **Automated tests.** Health endpoint unit test; migration up/down smoke test against a disposable database; lint and typecheck gates.
10. **Browser tests.** Load `/` and `/api/health` on the preview deployment; assert 200 and a visible commit SHA.
11. **Acceptance criteria.** CI green on a pull request; preview deployment reachable; `/api/health` reports database connectivity; `main` protected; zero secrets detected; ADR-001 recorded as approved or rejected.
12. **External dependencies and blockers.** Hosting account; managed Postgres; repository admin rights for protection rules. **Blocked until B1, B3 and B4 are resolved.**

## P03 — Public shell and content baseline

> **Status: DELIVERED LOCALLY (2026-12-03, branch `p03-public-platform`).** Eleven public routes,
> seven applicant pathways, a content model in `src/content/`, SEO surfaces (canonical metadata,
> sitemap, robots, generated Open Graph image), a contact form with shared client/server validation
> and an explicitly unavailable delivery path, and preliminary legal drafts. 132 unit/API tests,
> 26 database tests and 41 browser tests pass locally. Not delivered: any deployment, so nothing is
> VERIFIED in the sense this register uses. The CSP-nonce hydration defect found during this stage
> is fixed by rendering pages dynamically (see ledger §H, risk R-70).

1. **Objective.** Provide a navigable public shell (home, how it works, legal placeholders, sign-in entry) so later features have a place to live without designing the final product yet.
2. **Features and modules.** Layout, navigation, footer, static content pages, metadata and sitemap, error and not-found pages, feature-flag-gated sections.
3. **Dependencies.** P02.
4. **Files and systems likely affected.** `src/app/(public)/*`, `src/components/layout/*`, `src/lib/flags.ts`, `public/robots.txt`, sitemap route.
5. **Database changes.** None, except an optional `feature_flags` seed if flags are database-backed.
6. **API changes.** None public; optional internal flags endpoint.
7. **Frontend changes.** The only early milestone with deliberate layout work — a functional, neutral shell. No brand system and no responsive sweep.
8. **Security requirements.** Strict CSP and security headers; no third-party scripts; no analytics yet; no placeholder statistics presented as real data.
9. **Automated tests.** Route smoke tests; metadata and sitemap assertions; internal link checker.
10. **Browser tests.** Navigate every public route; assert no console errors; assert the sign-in entry point is present.
11. **Acceptance criteria.** All public routes render server-side, pass smoke tests, and contain no unverified claims or invented metrics.
12. **External dependencies and blockers.** None beyond P02.

## P04 — Core data model and migrations

1. **Objective.** Establish the canonical schema for identity, organisations, opportunities, applications, documents, commerce and audit, with constraints that encode the product's integrity rules.
2. **Features and modules.** Tables, enums, indexes, foreign keys, check constraints, soft-delete strategy, audit-log table, seed script for reference data (countries, currencies, sectors, entity types).
3. **Dependencies.** P02.
4. **Files and systems likely affected.** `src/db/schema/*`, `db/migrations/*`, `src/db/seed/*`, `docs/data-model.md`.
5. **Database changes.** Create `users`, `sessions`, `organisations`, `memberships`, `individual_profiles`, `org_profiles`, `funders`, `opportunities`, `opportunity_sources`, `opportunity_evidence`, `opportunity_requirements`, `opportunity_required_documents`, `opportunity_transitions`, `applications`, `application_events`, `documents`, `document_versions`, `notifications`, `notification_preferences`, `plans`, `plan_prices`, `subscriptions`, `entitlements`, `payments`, `payment_events`, `audit_logs`, `feature_flags`, `markets`, `consent_records`, `retention_policies`.
6. **API changes.** None.
7. **Frontend changes.** None.
8. **Security requirements.** Tenant-scoped foreign keys on all user data; audit table append-only (no update or delete grants); PII columns identified and documented; encryption-at-rest requirement recorded; no plaintext secrets in any column.
9. **Automated tests.** Migration up/down; constraint tests proving `PUBLISHED` requires `VERIFIED` plus reviewer plus evidence; cascade and restrict behaviour; seed idempotency.
10. **Browser tests.** None (no user-facing change); record the exemption.
11. **Acceptance criteria.** Migrations apply cleanly to an empty database and roll back; the state-machine constraint rejects an AI-only verification; the data-model document matches the schema; reference data seeds idempotently.
12. **External dependencies and blockers.** Approved stack from P02.

### P04 status (2026-12-03)

**Complete locally.** Branch `p04-core-data-model`; evidence in `CARAVAN_VERIFICATION_LEDGER.md` §I;
schema reference in `docs/DATA_MODEL.md`.

Delivered: `0001_core_domain` (30 tables, 21 enums, check constraints, partial unique indexes,
`set_updated_at` / publication-guard / append-only triggers), typed repositories, idempotent
reference seed, `npm run db:seed`, 47 new database tests, 6 new unit tests. The migration was applied
to an existing database as well as to empty databases.

Deliberate scope decisions, recorded as deviations rather than omissions:

- No down migration. Rollback is restore-from-backup; the project rule is forward-only.
- Commerce tables (plans, prices, subscriptions, entitlements, payments) were **not** created. No
  price or provider contract is approved, so encoding the previously discussed tiers would create a
  false impression of a billing model.
- Notification, consent, retention and session tables were left to P12/P17/P05, which own their
  shapes.
- No row-level security and no authorisation checks: the schema records actors, it does not decide
  whether they may act. P05/P06 must close this.

Acceptance criteria not met: "migrations … roll back" (deviation above) and any claim of
production readiness (nothing is deployed).

## P05 — Authentication, organisations and RBAC

1. **Objective.** Let real users sign up, verify, create or join an organisation and act under an explicit role, with sessions that are safe by default.
2. **Features and modules.** Email magic-link and/or password auth; email verification; password reset; MFA for privileged roles; session management; organisation creation; invitations; roles (`OWNER`, `ADMIN`, `MEMBER`, `VIEWER`, plus platform `SUPER_ADMIN`); profile completion for individuals and organisations.
3. **Dependencies.** P02, P04.
4. **Files and systems likely affected.** `src/app/(auth)/*`, `src/app/api/auth/*`, `src/lib/auth/*`, `src/lib/rbac.ts`, `src/middleware.ts`, email templates.
5. **Database changes.** Populate `users`, `sessions`, `organisations`, `memberships`, profiles; add `email_verified_at`, `mfa_secret`, `last_login_at`, invitation tokens.
6. **API changes.** Auth endpoints; `POST /api/organisations`; `POST /api/organisations/:id/invitations`; `PATCH /api/memberships/:id`.
7. **Frontend changes.** Functional auth screens and a settings area listing members and roles. No visual system.
8. **Security requirements.** HTTP-only, Secure, SameSite cookies; session rotation on privilege change; rate-limited auth with lockout; breached-password check if passwords are used; MFA enforced for `SUPER_ADMIN` and finance roles; server-side authorisation on every organisation route; invitation tokens single-use and expiring.
9. **Automated tests.** Signup, login and reset flows; role matrix for each protected route; cross-organisation access denial; session fixation and rotation.
10. **Browser tests.** Register → verify → create organisation → invite member → accept invitation → confirm role-scoped visibility.
11. **Acceptance criteria.** A new user completes the full journey in a browser; a `VIEWER` cannot perform admin actions even by calling the API directly; no endpoint returns another organisation's data.
12. **External dependencies and blockers.** Email provider account; MFA decision.

## P06 — Opportunity registry and admin CRUD

1. **Objective.** Make the opportunity entity real and governable, with the lifecycle state machine enforced in the database and in the service layer.
2. **Features and modules.** Opportunity CRUD (internal only at this stage); funder management; requirement and required-document lists; transition service; public detail page rendered only for `PUBLISHED` records.
3. **Dependencies.** P04, P05.
4. **Files and systems likely affected.** `src/app/api/opportunities/*`, `src/app/api/admin/opportunities/*`, `src/server/opportunities/*`, `src/app/(public)/opportunities/[slug]/page.tsx`.
5. **Database changes.** No new tables; add transition guard triggers and `published_at`, `withdrawn_at`, `expiry_checked_at` where missing.
6. **API changes.** Internal create, update and transition endpoints; public `GET /api/opportunities/:slug` restricted to `PUBLISHED` and non-expired.
7. **Frontend changes.** Functional admin form and a plain public detail page showing source URL, last-checked date and verification badge.
8. **Security requirements.** Admin-only authorisation; server-side transition validation (client state never trusted); no public exposure of `DISCOVERED` or `UNDER_REVIEW` records (404, not 403); audit record on every transition.
9. **Automated tests.** State-machine property tests (all illegal transitions rejected); public visibility tests; audit-write tests; slug uniqueness.
10. **Browser tests.** Admin creates a draft, is blocked from publishing without evidence with a clear reason, then publishes a verified record and views it publicly.
11. **Acceptance criteria.** Illegal transitions are impossible via API and via direct SQL; unpublished records are invisible publicly; every transition appears in the audit log.
12. **External dependencies and blockers.** None beyond P05.

**Status at P06 (2026-12-03, branch `p06-opportunity-registry`).** Delivered: provider and opportunity
registry repositories, the transition service with audit events, provenance tables (`opportunity_sources`,
`opportunity_evidence`, `opportunity_source_checks`, `provider_sources`), and the public catalogue
(`/opportunities`, `/opportunities/[slug]`) with search, filters, honest empty states and source evidence.
Not delivered, with reasons in ledger §L: the admin CRUD routes and admin UI (no admin role exists until
P15), the public JSON endpoint (P09 owns the search contract), and extra transition triggers (the P04
publication trigger already enforces the gate).

**P06-1 security and regression audit (2026-12-03).** Five defects were fixed and probed
(`tests/db/security-audit.test.ts`): a reviewer must now be a real, active, verified account; evidence
is internal at every status, with the public page reading a narrow projection; a system context
carries a runtime symbol brand so a JSON body cannot forge one; an archived provider cannot take new
listings; and archive timestamps are stable. Ledger §M, risks R-90…R-99. The stage's blockers are
unchanged: no admin role (P15), no ingestion (P07), no re-check job (P08).

## P07 — Discovery, ingestion and provenance

**Status: implemented and tested (2026-12-03, branch `p07-discovery-ingestion`).**

1. **Objective.** Bring opportunities in from controlled sources with full provenance, starting with the lowest-risk channels.
2. **Features and modules.** Source registry with domain allow-list; curated CSV/JSON import; RSS/Atom/JSON Feed, sitemap and HTML connectors; SSRF-safe retrieval; deterministic extraction with explicit uncertainty; candidate persistence with provenance; append-only change detection; duplicate assessment with a review queue; draft-only ingestion; run and error logs; partner adapter interface (no adapter registered); scheduler orchestration callable from a CLI.
3. **Dependencies.** P06.
4. **Files and systems affected.** `src/modules/discovery/{config,retrieval,connectors,parsers,normalisation,extraction,deduplication,repositories,ingestion,import,scheduling,services}`, `src/modules/database/schema/discovery.ts`, `drizzle/0005_discovery_engine.sql`, `drizzle/0006_curated_import.sql`, `scripts/discovery-run.ts`.
5. **Database changes.** Six tables (`discovery_sources`, `discovery_candidates`, `discovery_candidate_changes`, `discovery_candidate_matches`, `discovery_runs`, `discovery_run_errors`), two append-only triggers, one updated-at trigger, a partial unique index for one live run per source. `opportunity_sources`, `opportunity_evidence` and `opportunities` were reused unchanged; no column was added to them.
6. **API changes.** None. There is no admin API or route; registration, runs and imports are service and CLI operations. This is a deliberate deviation from the original sketch: an admin API without an admin role and console would be an unguarded write path.
7. **Frontend changes.** None. The admin/reviewer screens are deferred to P08/P15 so the frontend is not reworked twice.
8. **Security requirements (implemented).** HTTPS only; per-hop validation with a pinned resolved address; loopback/private/link-local/CGNAT/metadata blocked; per-source domain allow-list; redirect, size and timeout caps; content-type allow-list; robots respected; bounded retries; ingested text treated as data (script/style discarded, no HTML rendering, no instruction channel); `systemContext("discovery")` cannot accept evidence, verify, publish, update a draft or provider, record a source check or resolve a match.
9. **Automated tests.** 97 unit tests (normalisation, parsers, retrieval/SSRF, extraction, import) and 31 database tests (ingestion, provenance, idempotency, change log, dedupe, curated import, authorisation denials, run coordination, append-only triggers).
10. **Browser tests.** None, because there is no UI. The browser suite is unchanged (43 tests).
11. **Acceptance criteria (met).** Every ingested opportunity carries a source URL, retrieval time, content hash, run id and extraction method; it lands as `draft` with a `pending` source and `pending` claims; duplicates are flagged, never merged; no non-allow-listed domain is contacted; no discovery context can publish.
12. **External dependencies and blockers.** Partner agreements for any partner API (B8 remains open); legal review before enabling any source in a live environment; a hosted scheduler for `--due` (none exists yet).

**Delivered.** `docs/DISCOVERY.md`, `docs/DISCOVERY_SOURCE_POLICY.md`,
`docs/DISCOVERY_VERIFICATION.md`; evidence in `CARAVAN_VERIFICATION_LEDGER.md` §N.

**Deviations from the original sketch, recorded deliberately.**

- No admin API or frontend in P07. The review UI arrives with the verification workflow (P08) and the admin console (P15); building it twice would be waste.
- Discovery stores `initiated_by` as an internal purpose on the run, not a "channel" column on the source. The channel is implied by `retrieval_method` and `strategy`, both of which are recorded per run.
- `withdrawn` is still not an opportunity state; a withdrawal is out of scope here (R-95, P08).
- No AI assistance and no headless browser. Both would add an unverifiable step to a path that must stay deterministic.

**Carried into P08.** The change log now detects source drift, but nothing acts on it: a published record is not demoted when its source changes. `last_checked_at` is still not refreshed by discovery (discovery writes candidates, not checks). The reviewer queue exists in the database (`discovery_candidate_matches`, candidate statuses) but has no screen.

## P08 — Verification workflow, evidence and lifecycle jobs

1. **Objective.** Turn "we found it" into "we can defend it", and keep it true over time.
2. **Features and modules.** Reviewer queue; evidence capture (snapshot, content hash, archived copy, extractor version); per-opportunity checklist; reviewer sign-off with reason; staleness detection; scheduled re-check; expiry and withdrawal jobs; transition audit; public "last checked" and "source" display.
3. **Dependencies.** P06, P07.
4. **Files and systems likely affected.** `src/server/verification/*`, `src/jobs/recheck/*`, `src/jobs/expiry/*`, `src/app/api/admin/reviews/*`, `src/app/(public)/opportunities/[slug]/page.tsx`.
5. **Database changes.** `opportunity_evidence` (url, fetched_at, content_hash, storage_key, extractor_version), `opportunity_transitions`, `recheck_results`, `expiry_runs`.
6. **API changes.** Claim and assign review; submit decision; view evidence; public evidence summary endpoint.
7. **Frontend changes.** Functional review screen with source snapshot beside editable fields; public badge showing verification status and last-checked date.
8. **Security requirements.** Only authorised reviewers can verify; reviewer identity immutable in the record; evidence archive append-only and access-controlled; AI output cannot satisfy the reviewer requirement; least-privilege job credentials.
9. **Automated tests.** Re-verification required when the content hash changes; expiry job flips status at the closing date; withdrawal preserves history; reviewer-required constraint; idempotent job re-runs.
10. **Browser tests.** Reviewer opens a queue item, inspects evidence, approves, and the public page shows `PUBLISHED` with correct dates; a simulated closing date passes and the page becomes unavailable.
11. **Acceptance criteria.** No record reaches `PUBLISHED` without a named human reviewer and a stored evidence snapshot; material source change forces re-review; expired records leave public search without being deleted.
12. **External dependencies and blockers.** Archival storage; job scheduler; reviewer staffing decision.

**Carried in from P06-1.** Three gaps found in the audit belong here: `withdrawn` is not a state, so a
cancelled opportunity can only be archived (R-95); `last_checked_at` is stored but never refreshed, so
a published record can show a stale check date (R-94); and the re-check job must demote or flag a
record whose source changed rather than leave it published. Reviewer accounts must be verified before
they can sign off, which means the console needs a way to resend verification and to see who is
eligible.

**Carried in from P07.** Discovery now produces candidates with an append-only change log, duplicate
matches and per-run error records, and every draft has a pending source and pending claims. P08 must
consume those records rather than re-deriving them: the reviewer queue is
`discovery_candidate_matches` + candidate status, the drift signal is
`discovery_candidate_changes.changed_fields`, and the evidence excerpt is already on the candidate.
P08 must also add what P07 deliberately left out: a `withdrawn` state, `last_checked_at` refresh,
automatic demotion on material change, and the reviewer screen. Nothing in P07 wrote `accepted`
evidence, so P08 starts from a clean, unverified queue.

### P08 status (2026-12-03, branch `p08-human-verification`)

Delivered:

- Reviewer grants with per-permission authority (`reviewers`, `reviewer_permissions`,
  `reviewer_events`), provisioned only by CLI behind `REVIEWER_PROVISIONING_ENABLED` and a verified
  operator. Suspension and revocation apply on the next request.
- Evidence decisions (accept / reject / inconclusive / request more) with a meaningful-excerpt rule,
  an append-only decision table, and audit events.
- Claim conflict detection and resolution; open conflicts block verification.
- Duplicate confirmation with a non-destructive merge (`archived` + `merged_into_opportunity_id`),
  and a refusal to publish a merged record.
- A seven-item verification checklist stored with the decision; funder identity, programme identity
  and availability cannot be waived, the other four need a written reason.
- Publication as a separate permission, gated on a successful source check within 60 days, no open
  material change and no open recheck.
- `suspended` and `withdrawn` states; withdrawal hides a published record and keeps `published_at`.
- Source checks that separate attempt from success, a freshness classification, a material-change
  sweep that suspends published records and marks affected claims `requires_recheck`, and a recheck
  sweep that opens tasks.
- `/review` queue and `/review/[subjectType]/[id]` record screen with server actions; every action
  delegates to a service that checks the grant and permission.
- 37 new database tests, 18 new unit tests and 4 new browser tests; 302 unit, 251 database and 47
  browser tests pass locally.

Not delivered, and why: no scheduler (P18), no review notification email (P12), no reviewer console
for provisioning (P15), no second-approver rule (product decision, P21), no frontend redesign (P19).
The review screen is functional, keyboard-operable and labelled, but it has not been through the
responsive and accessibility verification pass.

**Carried into P09.** Search and facets must read only `published` records — the public read path
already enforces that — and must not surface `suspended`, `withdrawn`, `expired` or merged records.
P09 should also add a blocking key for duplicate assessment before the catalogue grows.

## P09 — Search, filtering and discovery experience

1. **Objective.** Let users find relevant, currently valid opportunities quickly and understand why each result matched.
2. **Features and modules.** Postgres full-text search with weighted fields; facets (country, region, sector, entity type, funding range, currency, deadline window, funder); sorting; pagination; saved-search foundation; empty and zero-result states; detail enrichment (eligibility, requirements, documents, apply link).
3. **Dependencies.** P06, P08.
4. **Files and systems likely affected.** `src/app/(public)/opportunities/page.tsx`, `src/app/api/search/route.ts`, `src/server/search/*`, `src/db/schema` indexes.
5. **Database changes.** `tsvector` generated column with a GIN index; facet indexes; optional `opportunity_search_view`.
6. **API changes.** `GET /api/search` with validated filter parameters; `GET /api/opportunities/:slug` extended with requirements and documents.
7. **Frontend changes.** Functional list, filter sidebar and detail page. Layout remains the P03 shell.
8. **Security requirements.** Parameterised queries only; result count and page-size caps; rate limiting; only `PUBLISHED` and non-expired rows are searchable; no leakage of internal reviewer notes.
9. **Automated tests.** Relevance on a fixture corpus; filter combinations; expired-record exclusion; injection attempts; pagination boundaries.
10. **Browser tests.** Search by keyword and filter by country plus deadline; verify result counts and that clicking through lands on the correct detail page; verify an expired record never appears.
11. **Acceptance criteria.** Search returns only publishable records; every filter is reflected in a shareable URL; p95 query time is within the agreed budget on a seeded dataset.
12. **External dependencies and blockers.** A seed corpus of legitimately sourced opportunities for testing (real records or clearly labelled fixtures, never invented as live data).

## P10 — Eligibility matching and application readiness

1. **Objective.** Tell a user, explainably, whether they are likely eligible and what they must prepare.
2. **Features and modules.** Structured eligibility rules per opportunity; profile-to-rule evaluation; readiness checklist derived from required documents and requirements; readiness score with per-item reasons; guidance disclaimers; admin coverage report for unmapped rules.
3. **Dependencies.** P05, P09.
4. **Files and systems likely affected.** `src/server/eligibility/*`, `src/server/readiness/*`, `src/app/(app)/opportunities/[slug]/readiness/page.tsx`.
5. **Database changes.** `eligibility_rules` (structured), `readiness_assessments` (snapshot of inputs and outputs), optional `rule_coverage`.
6. **API changes.** `POST /api/eligibility/evaluate`; `GET /api/readiness/:applicationId`.
7. **Frontend changes.** Functional readiness panel listing pass, fail and unknown with reasons and links to the official requirement text.
8. **Security requirements.** Deterministic evaluation only — no generative text in eligibility output; profile data used only for the requesting organisation; assessments stored with the inputs that produced them so results are reproducible.
9. **Automated tests.** Rule-engine truth tables; boundary values (turnover, entity age, employee count); unknown-rule handling; reproducibility; cross-tenant denial.
10. **Browser tests.** Complete a profile, open a matched opportunity, confirm the checklist and score, change a profile field and confirm the result updates with a visible reason.
11. **Acceptance criteria.** Every score is accompanied by reasons traceable to a rule or requirement; no result is presented as a guarantee; results reproduce exactly from stored inputs.
12. **External dependencies and blockers.** Product decision on rule coverage for the first market; legal review of disclaimer wording.

**Delivered at P12.5 (2026-12-03), and what changed from the plan above.**

- The module lives at `src/modules/readiness/` (`templates.ts`, `rules.ts`, `service.ts`,
  `actions.ts`), not `src/server/readiness/*`; the workspace is `/readiness` rather than a nested
  opportunity route, so an applicant sees one checklist across opportunities.
- The API is versioned (`/api/v1/readiness`, `/api/v1/readiness/[id]`, `/api/v1/readiness/claims`,
  `/api/v1/actions`, `/api/v1/actions/[id]`, `/api/v1/actions/plan`), not `/api/eligibility/evaluate`.
- There is no readiness score. Item 2 asked for "a readiness score with per-item reasons"; the
  delivered outcome is a five-value vocabulary (`ready_for_application`, `requires_review`,
  `needs_information`, `in_progress`, `not_started`) with per-item reasons. A numeric score invites
  a probability claim the platform cannot support.
- Assessments store the template slug and version plus a hash of the inputs, not the full profile
  snapshot: the profile is re-read from its own table, so a change is visible immediately and the
  stored row cannot drift into a stale copy of personal data.
- Not delivered here: an opportunity-scoped checklist (`/readiness?opportunity=` reads the
  parameter but the checklist stays global), the admin coverage report for unmapped criteria, and
  the browser test that opens a matched opportunity. They stay with P10 follow-up and P15.

## P11 — Application tracker and secure document management

1. **Objective.** Let organisations track applications and store sensitive documents safely, with hard tenant isolation.
2. **Features and modules.** Applications linked to opportunity and organisation; stage pipeline with history; document upload, versioning, replacement and deletion; checklist linkage; per-document status; audit trail; storage quotas.
3. **Dependencies.** P05, P10.
4. **Files and systems likely affected.** `src/app/(app)/applications/*`, `src/app/api/applications/*`, `src/app/api/documents/*`, `src/server/documents/*`, `src/jobs/scan/*`.
5. **Database changes.** `applications`, `application_events`, `documents`, `document_versions`, `document_scans`, `storage_quotas`.
6. **API changes.** Application CRUD and stage transitions; `POST /api/documents/upload-url`; `POST /api/documents/:id/complete`; `GET /api/documents/:id/download-url`; `DELETE /api/documents/:id`.
7. **Frontend changes.** Functional tracker board, application detail, upload control with progress and scan status.
8. **Security requirements.** Private bucket; short-lived signed URLs bound to the requesting membership; allow-listed MIME plus magic-byte sniffing; size and page limits; AV scan before the document is marked available; quarantine bucket; no inline rendering of untrusted files; filename sanitisation; per-organisation quotas; deletion leaves an audit record; encryption at rest and in transit.
9. **Automated tests.** Cross-tenant download denial (the critical test); MIME spoof rejection; oversize rejection; infected-file quarantine path using a test signature; quota enforcement; version-history integrity.
10. **Browser tests.** Upload a PDF to application A and confirm it appears; sign in as another organisation and confirm it is neither listed nor retrievable by direct URL.
11. **Acceptance criteria.** A document is never retrievable across organisations, by ID guessing, or after deletion; infected files never become available; every document action is audited.
12. **External dependencies and blockers.** Object storage; AV scanning service; retention-policy decision (B6).

## P12 — Notifications, reminders and saved searches

1. **Objective.** Keep users informed about deadlines and changes without becoming noise.
2. **Features and modules.** Transactional email transport with versioned templates; in-app notification centre; preferences; suppression list; deadline reminders; new-match alerts for saved searches; status-change notifications.
3. **Dependencies.** P08, P09, P11.
4. **Files and systems likely affected.** `src/server/notifications/*`, `src/jobs/reminders/*`, `src/app/api/notifications/*`, `src/app/(app)/notifications/page.tsx`, email templates.
5. **Database changes.** `notifications`, `notification_preferences`, `email_log`, `suppressions`, `saved_searches`.
6. **API changes.** List and read notifications; update preferences; create saved search; unsubscribe endpoint with a signed token.
7. **Frontend changes.** Functional notification list and preference toggles; saved-search control on the search page.
8. **Security requirements.** Unsubscribe tokens signed and single-use; no PII in subject lines; rate-limited sending; bounce and complaint handling; no notification content that reveals another tenant's data.
9. **Automated tests.** Template rendering; preference suppression; idempotent reminder job (no duplicate sends); unsubscribe token validation; failed-send retry with backoff.
10. **Browser tests.** Save a search, trigger a fixture match, confirm the in-app notification, disable the preference and confirm no further notification is created.
11. **Acceptance criteria.** No duplicate reminders on job re-run; unsubscribes honoured immediately; every send logged with template version.
12. **External dependencies and blockers.** Email provider; sending-domain authentication (SPF, DKIM, DMARC).

## P13 — Plans, entitlements and subscription state

1. **Objective.** Model commercial tiers and gate features server-side, without touching real money.
2. **Features and modules.** Plan catalogue as configuration; per-market prices (NGN first, GBP later); entitlements matrix; subscription lifecycle (trialing, active, past_due, cancelled, expired); feature-gate middleware; upgrade prompts; admin overrides; billing history fed only by real records.
3. **Dependencies.** P05, P09, P11.
4. **Files and systems likely affected.** `src/server/billing/*`, `src/lib/entitlements.ts`, `src/app/(app)/billing/*`, `src/app/api/subscriptions/*`.
5. **Database changes.** `plans`, `plan_prices`, `subscriptions`, `entitlements`, `subscription_events`, `billing_overrides`.
6. **API changes.** `GET /api/plans`; `POST /api/subscriptions/change` (state only, no charge); an entitlement-check helper used by all gated routes.
7. **Frontend changes.** Functional pricing page and billing settings with a clear test-mode banner whenever payments are not live.
8. **Security requirements.** Server-side entitlement enforcement on every gated route and API; no client-trusted plan; price changes versioned, never overwritten; overrides require an admin role and an audit record.
9. **Automated tests.** Entitlement matrix per plan; gated-route denial for free accounts; price-versioning immutability; lifecycle transitions.
10. **Browser tests.** A free user is blocked from a paid feature and shown the upgrade path; an admin override grants access and the change appears in the audit log.
11. **Acceptance criteria.** No gated capability is reachable without a server-side entitlement check; every plan change is versioned and auditable; the UI never claims a subscription exists without a real subscription record.
12. **External dependencies and blockers.** Pricing decision (current prices are unconfirmed intentions); market and currency confirmation (B5).

## P14 — Payment integration (sandbox only)

1. **Objective.** Integrate Paystack and Flutterwave so subscriptions can be purchased and reconciled, operating exclusively in test mode until launch approval.
2. **Features and modules.** Provider adapter interface; checkout initiation; webhook handlers with signature verification; idempotency; payment and subscription reconciliation; refund markers; mode detection and guard; dunning states; receipt records.
3. **Dependencies.** P13.
4. **Files and systems likely affected.** `src/server/payments/*`, `src/app/api/webhooks/paystack/route.ts`, `src/app/api/webhooks/flutterwave/route.ts`, `src/app/api/checkout/*`, `src/config/billing.ts`.
5. **Database changes.** `payments`, `payment_events`, `webhook_deliveries`, `reconciliation_runs`, `provider_customers`.
6. **API changes.** `POST /api/checkout/session`; webhook endpoints; `GET /api/payments/:id`.
7. **Frontend changes.** Functional checkout redirect or iframe flow, and a result page stating the mode plainly ("Test payment — no money moved").
8. **Security requirements.** Secrets server-side only; signature verification on every webhook; timestamp tolerance and replay protection; idempotency keys; server-side amount and currency verification against the stored plan price; no card data stored; callback-origin allow-list; live-mode hard block unless `BILLING_LIVE_ENABLED=true` **and** an approval record exists; alerts on signature failures.
9. **Automated tests.** Webhook signature valid, invalid and replayed; amount tampering rejection; idempotent duplicate handling; mode-guard tests (live keys refused without approval); reconciliation against fixture payloads.
10. **Browser tests.** Complete a Paystack test-card checkout, confirm the subscription activates and the UI shows test mode; replay the webhook and confirm no double entitlement.
11. **Acceptance criteria.** End-to-end test-mode subscription works; forged or replayed webhooks are rejected; the application cannot start in production with live keys and no approval; zero real money can move.
12. **External dependencies and blockers.** Paystack test account and keys; Flutterwave test account and keys; legal review before any live key exists; **no real charges during this programme**.

## P15 — Admin console

1. **Objective.** Give operators the controls the brief requires, with least privilege and a complete audit trail.
2. **Features and modules.** Opportunity management; source verification console; user and organisation management; application readiness oversight; subscription management; audit-log viewer with filters and export; platform configuration and feature flags; security monitoring view.
3. **Dependencies.** P06, P08, P11, P13, P14.
4. **Files and systems likely affected.** `src/app/(admin)/*`, `src/app/api/admin/*`, `src/server/admin/*`.
5. **Database changes.** `admin_actions` if separate from `audit_logs`; `feature_flags` history; saved admin views.
6. **API changes.** Admin-scoped endpoints for each console, all audited.
7. **Frontend changes.** Functional admin screens inside the existing shell; no visual redesign.
8. **Security requirements.** Separate admin role; MFA required; step-up confirmation for destructive or financial actions; no impersonation without an audited, time-boxed grant; restricted audit-export access; admin routes excluded from sitemaps and never indexed.
9. **Automated tests.** Admin authorisation matrix; audit completeness for every admin mutation; destructive-action confirmation; export permissions.
10. **Browser tests.** Admin verifies an opportunity, suspends a user, changes a plan override, then finds all three actions in the audit log with actor and timestamp.
11. **Acceptance criteria.** Every state-changing admin action is audited; non-admins cannot reach any admin route by URL or API; destructive actions require explicit confirmation.
12. **External dependencies and blockers.** Staffing and role-assignment decision.

**Carried in from P06-1.** The registry already demands an internal `admin_console` context and refuses
a `background_job` context, so the console must mint that context server-side from a session-derived
admin grant and never from a request body (R-90). Reviewers must have verified emails (M-02), so the
console needs the eligibility view before the review queue is usable. R-96 stays open until the role
and grant model exists.

## P16 — Marketing, SEO and consent-gated analytics

1. **Objective.** Make CARAVAN discoverable and measurable without fabricating traction or tracking users without consent.
2. **Features and modules.** Landing and campaign pages; SEO metadata, sitemap and structured data; content blocks; UTM registry; consent banner and preference centre; analytics event schema; conversion funnels from real events only.
3. **Dependencies.** P03, P09.
4. **Files and systems likely affected.** `src/app/(public)/*`, `src/components/marketing/*`, `src/lib/analytics/*`, `src/app/api/consent/*`, `src/lib/seo.ts`.
5. **Database changes.** `consent_records`; optional `campaigns`; optional `analytics_events` if first-party storage is chosen.
6. **API changes.** Consent capture endpoint; optional first-party event ingestion.
7. **Frontend changes.** Marketing pages using the P03 shell; consent banner; no design-system work.
8. **Security requirements.** No non-essential script before consent; documented tag inventory; IP truncation; no PII in analytics payloads; no invented metrics in copy; admin-only marketing controls.
9. **Automated tests.** Consent gate blocks tags before opt-in; event schema validation; SEO metadata presence; structured-data validity.
10. **Browser tests.** Visit with consent denied and confirm zero analytics requests; grant consent and confirm events fire; verify sitemap and robots.
11. **Acceptance criteria.** No analytics request before consent; every displayed number derives from real stored events; SEO artefacts validate.
12. **External dependencies and blockers.** Analytics vendor decision (cloud or first-party); privacy notice wording (B6).

## P17 — Security hardening, privacy and compliance

1. **Objective.** Close the high-severity gaps systematically and produce the compliance evidence a real funding platform needs.
2. **Features and modules.** Threat model; rate limiting across auth, search, upload and webhooks; CSP and security headers; CSRF protection; SSRF guards; retention jobs; subject-access and erasure flows; DPIA; processor register and DPAs; backups with restore drill; secret rotation; dependency and container scanning; penetration-test remediation.
3. **Dependencies.** P05, P11, P13, P14.
4. **Files and systems likely affected.** `src/middleware.ts`, `src/lib/security/*`, `src/jobs/retention/*`, `docs/privacy/*`, `docs/security/*`, `infra/*`.
5. **Database changes.** `retention_policies`, `data_subject_requests`, consent extensions, deletion tombstones.
6. **API changes.** `POST /api/privacy/export`; `POST /api/privacy/delete`; admin request-tracking endpoints.
7. **Frontend changes.** Functional privacy centre (export, delete, consent history).
8. **Security requirements.** This milestone *is* the security requirement set: MFA coverage, least privilege, audit completeness, encryption, rate limits, secure headers, tested restore, documented incident response, NDPC registration decision, and UK GDPR readiness noted for P20.
9. **Automated tests.** Rate-limit behaviour; header assertions; CSRF rejection; SSRF guard; retention job deletes only eligible rows; export completeness; delete removes documents from storage as well as the database.
10. **Browser tests.** Request an export and download it; request deletion and confirm the account is inaccessible and documents are gone; verify consent history renders.
11. **Acceptance criteria.** No Critical or High threat-model finding remains open without a signed risk acceptance; a restore drill has been performed and timed; retention jobs run and are monitored.
12. **External dependencies and blockers.** Legal counsel; NDPC registration decision (B6); penetration-test provider.

**Carried in from P06-1.** Two controls need to land here: the rate limiter is in-memory and wired only
to the contact route, so a shared store is required before more than one instance serves traffic
(N-1, R-64); and `/status` publishes readiness detail — which variable is missing, which provider is
configured — to anonymous callers, so decide whether that detail moves behind authentication
(N-7, R-97).

## P18 — Reliability, background jobs and observability

1. **Objective.** Make the system dependable: jobs run, failures are visible, recovery is routine.
2. **Features and modules.** Job queue with retries, backoff and dead-letter; scheduler for re-check, expiry, reminders, reconciliation and retention; idempotency keys; structured logging with correlation IDs; error tracking; uptime and synthetic checks; alert routing; dashboards; runbooks.
3. **Dependencies.** P08, P12, P14.
4. **Files and systems likely affected.** `src/jobs/*`, `src/lib/queue/*`, `src/lib/logging/*`, `infra/alerts/*`, `docs/runbooks/*`.
5. **Database changes.** `job_runs`, `job_failures`, `dead_letters`.
6. **API changes.** Internal job-trigger endpoint protected by a service token; health and readiness endpoints extended.
7. **Frontend changes.** Optional internal job-status page for admins.
8. **Security requirements.** Job endpoints authenticated and not publicly routable; logs exclude PII and secrets; alert channels protected; least-privilege job credentials.
9. **Automated tests.** Retry and dead-letter behaviour; idempotent re-execution; log redaction; readiness endpoint reflects dependency health.
10. **Browser tests.** Trigger a job run from the admin page and confirm status transitions and a visible result.
11. **Acceptance criteria.** A failed job alerts within the agreed window; re-running a job never duplicates side effects; every job run is recorded with duration and outcome.
12. **External dependencies and blockers.** Queue and monitoring providers; on-call arrangement.

**Status (2026-12-03).** Partly landed. `GET|POST /api/cron/discovery` is the scheduler
entry point: it requires `DISCOVERY_SCHEDULER_SECRET` (32+ characters) and answers `503` when
unset, so it is off unless an operator turns it on. It runs the same path as a reviewer's
manual run and records `trigger = 'schedule'`. The admin console distinguishes
`NOT_CONFIGURED` from `CONFIGURED_NOT_YET_VERIFIED` and `VERIFIED` on the evidence of a
completed scheduled run, and reports sources due now, overdue and scheduled failures in seven
days. Discovery already reaps runs abandoned by a dead process, and a failed pass records the
attempt so a failing source is retried on its next cadence rather than in a loop. Evidence:
`CARAVAN_VERIFICATION_LEDGER.md` §AB.

Still open: no hosted cron is provisioned in this environment (the console reads
`NOT_CONFIGURED`, correctly); the review sweeps have no HTTP trigger of their own; there is no
queue, dead-letter store, alert routing or on-call arrangement.

## P19 — Frontend completion, responsive and accessibility verification

1. **Objective.** Complete the product's interface as a coherent whole and verify it on real devices and with assistive technology. **This is the designated frontend stage.**
2. **Features and modules.** Design-token consolidation; component-library cleanup; navigation and information architecture; empty, loading, error and permission states; responsive layouts; keyboard navigation; focus management; screen-reader labels; contrast; motion preferences; form validation messaging; print styles for application summaries.
3. **Dependencies.** All user-facing milestones (P03, P05, P06, P09, P10, P11, P12, P13, P15, P16, P17).
4. **Files and systems likely affected.** `src/components/*`, `src/app/**/layout.tsx`, `src/styles/*`, `docs/design/*`.
5. **Database changes.** None expected.
6. **API changes.** Only additive fields required by improved states.
7. **Frontend changes.** This is the comprehensive frontend milestone: consolidation, redesign where justified, responsive and accessibility remediation across all screens.
8. **Security requirements.** No client-side authorisation; sensitive data never rendered into cached HTML; CSP-compatible component patterns; no secrets or internal identifiers in the DOM.
9. **Automated tests.** Component tests for every state; axe accessibility assertions in component tests; visual regression snapshots at defined breakpoints.
10. **Browser tests.** Full journeys at mobile, tablet and desktop widths; keyboard-only completion of signup, search, readiness and upload; screen-reader smoke check; zoom to 200% without loss of function.
11. **Acceptance criteria.** WCAG 2.2 AA conformance on primary journeys; no horizontal scroll at 320 px; all interactive elements reachable by keyboard; automated axe run reports no serious or critical violations; visual regressions reviewed.
12. **External dependencies and blockers.** Accessibility audit provider (recommended); device lab or real-device testing.

## P20 — Geographic expansion: Abuja and London/UK

1. **Objective.** Extend the platform beyond the initial Nigeria-wide scope to Abuja-specific and UK markets without forking the product.
2. **Features and modules.** Market entity with enable and disable; per-market currencies and pricing; region-scoped eligibility rules; locale and timezone handling; UK-specific opportunity sources; regulatory checklist per market; market-scoped admin controls; cross-border data-transfer documentation.
3. **Dependencies.** P08, P09, P13, P17.
4. **Files and systems likely affected.** `src/server/markets/*`, market-aware public routing, `src/lib/i18n/*`, `src/config/markets.ts`.
5. **Database changes.** `markets`, `market_opportunity_links`, market-scoped prices, `regulatory_checklists`.
6. **API changes.** Market-aware query parameters and defaults; admin market-configuration endpoints.
7. **Frontend changes.** Market switcher and market-scoped copy. Full visual treatment deferred to any post-P19 design iteration.
8. **Security requirements.** Data-residency decision enforced; cross-border transfer mechanism documented; UK GDPR and ICO obligations satisfied before UK go-live; tenant isolation never weakened across markets.
9. **Automated tests.** Market isolation (a UK user cannot see unpublished NG-only records unless eligible); currency formatting; timezone-correct deadlines; market-scoped eligibility.
10. **Browser tests.** Switch to the UK market, search, open an opportunity, confirm currency and deadline rendering; confirm Abuja-specific filtering.
11. **Acceptance criteria.** A market can be enabled or disabled without code changes; deadlines render correctly in local time; the compliance checklist for each enabled market is complete and signed.
12. **External dependencies and blockers.** UK legal review; ICO fee registration ("Under the Data Protection Act 2018 organisations processing personal information are required to pay a data protection fee unless they are exempt."); UK funding-source partnerships; FX and pricing decisions.

## P21 — Production readiness gate and launch

1. **Objective.** Decide, on evidence, whether CARAVAN may serve real users and take real money.
2. **Features and modules.** Launch checklist; load test; disaster-recovery drill; security review sign-off; legal pack (terms, privacy, refunds, disclaimers); support process; status page; staged rollout with feature flags; live-billing activation control.
3. **Dependencies.** All prior prompts.
4. **Files and systems likely affected.** `docs/launch/*`, `docs/runbooks/*`, `src/config/*`, infrastructure configuration.
5. **Database changes.** None; production migration rehearsal and verification only.
6. **API changes.** None; production configuration only.
7. **Frontend changes.** Final content review and removal of test-mode banners once billing is approved.
8. **Security requirements.** No open Critical or High findings; penetration-test remediation verified; backups and restore proven; MFA enforced for all privileged accounts; incident response rehearsed; secrets rotated; live keys provisioned only after written approval.
9. **Automated tests.** Full regression suite; load test at the agreed concurrency; smoke suite against production after deploy.
10. **Browser tests.** Every primary journey on the production candidate, including a test-mode payment and a full document lifecycle.
11. **Acceptance criteria.** Every gate item signed with a name and date; rollback rehearsed; monitoring and on-call active; go/no-go decision recorded.
12. **External dependencies and blockers.** Legal sign-off; provider live-account approval; NDPC and ICO positions confirmed; support staffing.

---

## Delivery record — P09 and P10 (2026-12-03, branch `feat/caravan-foundation`)

**Delivered against P09.** Full-text search over a weighted `search_vector` with
a GIN index; keyword matching that filters rather than only ranks; category,
instrument, country, applicant-type, sector, amount and closing-date filters;
facets; explicit pagination metadata; a validated `GET /api/v1/opportunities`
and `GET /api/v1/opportunities/[slug]`; one added instrument filter on the
existing catalogue page. Saved searches and the detail-page enrichment were
**not** delivered and remain in P09's scope for the frontend completion stage.

**Delivered against P10.** Individual and organisation eligibility profiles with
per-field provenance and immutable versions; a deterministic eligibility engine
with four outcomes, per-criterion explanations, persisted results and an input
hash; `GET|PUT /api/v1/profiles`, `POST /api/v1/assessments`,
`GET /api/v1/assessments/[id]`; a reviewer inspection endpoint. The application
readiness checklist and the document requirements a user must satisfy were
**not** delivered — they depend on P11.

**Not delivered, deliberately.** No application record, no document upload, no
notification, no plan or payment, no admin console, no scheduler. Those remain
P11–P18 in the order below.

**Evidence.** `CARAVAN_VERIFICATION_LEDGER.md` § P (Q-1 … Q-27): 626 tests pass,
build exit 0, seven v1 routes emitted. No browser verification was performed.

**Next milestone — exact.** P11: application tracker and secure document
management, starting with the application and document tables plus a storage
abstraction that refuses to enable itself without a driver, credentials and a
malware-scanning path.

## 4. Constraint compliance

| Constraint from the brief | How this roadmap honours it |
|---|---|
| Preserve existing working functionality | Nothing exists; nothing was deleted. P02 adds only new files. |
| Preserve the Freebuff programme | Not located in the repository or in E.V. (code search: 0 hits). Held as blocker B2; P02 scope remains open for it. |
| Do not replace architecture without evidence | No architecture exists; ADR-001 is proposed and requires explicit approval before P02. |
| No deletion of data, migrations, auth or features | No data, migrations, auth or features exist to delete. |
| No fabricated integrations, opportunities, customers, revenue or metrics | Fixtures are labelled as fixtures; public copy may show only metrics derived from real stored events; payment UI must display test mode. |
| Never treat AI-found opportunities as verified | Enforced by database constraint and service guard in P04 and P06; AI output capped at `DISCOVERED`. |
| Do not activate real billing without readiness | P13 is state-only; P14 is sandbox-only with a hard live-mode block; P21 is the only path to live keys. |
| No real charges during the audit | No payment code exists and no provider was contacted. |
| Frontend consolidation deferred | P03 is a functional shell; comprehensive redesign, responsive and accessibility verification are confined to P19. |
| No production-readiness claims from unit tests | Definition of Done and the ledger require exercised end-to-end runs before VERIFIED. |

## 5. First implementation milestone (exact)

**P02 — Foundation and Governance**, contingent on ADR-001 approval.

> **Delivery status:** code-level deliverables (1, 2, 3, 4, 6, 7) are implemented and verified
> locally — see `CARAVAN_VERIFICATION_LEDGER.md` §G. Deliverable 5 (preview deployment) and the
> branch-protection part of 6 are **not done**; they need a hosting account and repository
> administrator action. Exit criteria are therefore not yet met: no merged pull request with green
> CI, no preview URL, no verified branch protection.

Deliverables:

1. Framework scaffold on the approved stack, TypeScript strict mode.
2. Managed Postgres connection plus a Drizzle migration harness with a single empty baseline migration.
3. `GET /api/health` reporting version, commit SHA, database reachability and payment mode.
4. CI on pull requests: install, lint, typecheck, unit tests, migration up/down smoke test, build.
5. Preview deployment per pull request with the health endpoint reachable.
6. Repository governance: branch protection on `main`, secret scanning with push protection, dependency and code scanning, `.gitignore`, `LICENSE`, `SECURITY.md`, `CONTRIBUTING.md`, `.env.example`, `docs/adr/0001-architecture.md`.
7. Ledger entries recording each of the above with command and observed output.

Exit criteria: a merged pull request shows green CI; the preview URL serves `/api/health` with `database: ok`; no secret is detected; `main` rejects direct pushes; ADR-001 is recorded as approved.

## 6. Sizing (no fabricated timelines)

| Size | Prompts |
|---|---|
| S — small, well understood | P03, P12, P18 |
| M — moderate, new subsystem | P02, P05, P07, P09, P13, P16, P20 |
| L — large, integrity-critical | P04, P06, P08, P10, P11, P14, P15, P17, P19, P21 |

Calendar estimates are deliberately omitted: they depend on team size, provider approvals and legal review, none of which are known. Sequencing and gates, not dates, are the contract.


## Delivery record — P11 source governance and real discovery (2026-12-03, branch `feat/caravan-foundation`)

**Objective.** Make discovery governable: record who may be read, why a
publisher is trusted, what happened on each attempt, and what changed.

**Delivered.**

- Lifecycle state machine (`discovered → under_review → active → paused /
  degraded / blocked / retired`) with named activation blockers.
- `discovery_source_reviews` — append-only decisions with reviewer, reason,
  evidence URL and both statuses.
- Reliability heuristic with reasons and limitations; `high` unreachable without
  a primary source on an official domain.
- Health tracking separated from reliability and lifecycle.
- Connector registry with versions, config schemas, access policies and
  `planned` status; run provenance records connector id and version.
- Reviewer APIs for sources, health, executions, duplicates, evidence and
  change history; permissions `source.read`, `source.manage`, `discovery.run`.
- Instrument filter verified in a browser (closes carry-forward §3.1).

**Migration.** `drizzle/0013_source_governance.sql` — four enums, one table, one
append-only trigger, new lifecycle values and evidence-link columns. Verified on
a scratch database: 61 tables, 14 migrations, 48 enum types, no invalid foreign
keys, second apply is a no-op.

**Tests.** Unit 351/351 (32 files), database 300/300 (22 files), browser 8/8 for
the instrument filter. Type, lint and Prettier clean. CI seeds the labelled
fixtures with `npm run e2e:fixtures` before running Playwright.

**Not delivered, deliberately.** No live crawl, no partner connector, no
scheduler, no admin UI for sources. Those are P12 and P15 work.

## Delivery record — P12 discovery source governance and review coverage (2026-12-04, branch `feat/caravan-foundation`)

**Objective.** Make it possible to review a publisher's compliance, record the
decision, activate the source, retrieve it for real, and let a reviewer see how
well the evidence supports the resulting draft.

**Delivered.**

- `recordComplianceReview` — one transaction that locks the source row, validates
  the evidence URL is HTTPS, writes the compliance columns, appends a
  `discovery_source_reviews` row and an audit event.
- `scripts/source-govern.ts` (`npm run source:govern -- list | seed | review |
  activate | deactivate`) as the only CLI path that moves a source in or out of
  `active`.
- `robots.txt` `Crawl-delay` parsed and returned alongside the rules.
- Review detail page: provenance (run, connector, version, URL, retrieval time,
  HTTP status, content hash), field coverage, and evidence age now appear before
  the evidence list.
- Naira amount extraction (`N50,000`, `=N=500,000`) and a `failures[]` report
  from source seeding.

**First live retrieval.** `lagos-state-employment-trust-fund`, reviewed and
activated, retrieved once: HTTP 200, 34,852 bytes, one draft ("MSME Loan
Programme") with 8 pending claims and no invented amount. Fixing this required
repairing the SSRF-safe client's pinned `lookup`, which Node's dual-stack
address request rejected (P12-D1).

**Tests.** 669 unit and database tests across 55 files; 55 browser tests against
a seeded fixture database; type, lint and Prettier clean.

**P19.2 — per-publisher extraction rules (2026-12-05).** A publisher rule now
describes one publisher: the URL paths that are programme pages, the paths that are
hubs, news, sector or corporate pages, the region the funding content sits in, and
the wording that publisher uses for tiers and rates. The rule is selected by source
slug, so a new publisher is a new file and a fixture rather than a pipeline change,
and a rule may narrow what the generic pipeline accepts but never widen it.

| Rule | Candidates | Refused before a candidate exists |
|---|---|---|
| `lagos-state-employment-trust-fund` | `/content/msme-loan-programme` | home page, beneficiaries, news |
| `bank-of-industry` | `/sustainability/<fund>/` | `/who-we-serve/` hubs, `/products/` archive, `/thematic-area/`, `/sector/` shells, news, events, corporate pages, application portals |

Three defects were found by running the rules against the live pages and fixed at the
extractor:

1. **A category hub became one opportunity.** `/who-we-serve/msmes/` names fifteen
   products in its own `h2` headings and states no amount; it produced a draft titled
   "MSMEs". A rule may now name hub paths, which are classified `listing` and refused
   (`page_type_listing`).
2. **A live run failed on a long sentence.** The second instrument component's evidence
   on LSETF ran past the 400-character cap in the stored extraction, so the run ended
   with `too_big` instead of a candidate. Evidence is now clamped to the cap where it
   is produced.
3. **The BOI candidate set was wrong.** `/short-medium-and-long-term-financing/`,
   `/business-advisory/` and `/idice/` are not dated calls; `/sustainability/<fund>/`
   is where the Bank publishes open calls. The rule now selects that path.

Measured on the live pages: LSETF `programme`, quality 0.94, three tiers (six figures)
with publisher labels; BOI Adaptation Fund `programme`, quality 0.94, closes
2026-12-15; BOI MSME hub `listing`, refused. Live runs: BOI 1 retrieved / 1 extracted /
1 draft ("Adaptation Fund"), LSETF 1 / 1 / duplicate (the draft exists), 0 failed.

**Limitations recorded, not fixed.**

- A page that publishes several calls is one draft. The Adaptation Fund page carries
  two REOIs, each with its own deadline; the draft records the page, not the calls.
  Splitting one page into several candidates needs a section model (P19.2a).
- Tiers are written when a draft is created. The LSETF draft created before the rule
  keeps the seven rows it was made with, including a ₦50bn figure and no labels, and
  `scripts/draft-remediate.ts` does not touch funding rows (P19.2b). The draft stays
  `draft`; nothing is published from it.
- Instrument classification reads the page's first money word. On a page that both
  describes a facility and procures services, the facility wins (`loan`), with
  `grant` recorded as a component.

**Tests.** `tests/unit/discovery-publishers.test.ts` (page types, hub refusal, evidence
kept), `tests/unit/discovery-instruments.test.ts` (evidence clamp),
`tests/db/discovery-publishers.test.ts` (nine tests: one draft per publisher, hub
refused, no funding rows without a stated amount). Suite totals: unit + API 592/592
(53 files); database 460/460 (40 files); typecheck, lint and format clean (W-21..W-25).

**Carried forward (in order).**

1. **P12.3 — tiered and structured funding amounts.** A programme that states
   several figures (`N50,000 - N500,000` per beneficiary plus a `=N=500,000`
   maximum) must be recorded as a structure, not left blank. Needs a schema
   decision (a tier table or a JSON structure column) and reviewer UI.
2. **P12.4 — sentence-level claim text.** Claims currently carry the whole
   retrieved document; a window around the matched sentence is what a reviewer
   can actually check.
3. **P12.5 — permanent browser test for the reviewer detail page**, including
   the provenance/coverage/freshness order, replacing the throwaway check
   recorded as P12-N1.
4. **P12.6 — review the remaining nine seeded sources** through the same
   compliance path, one at a time, before any scheduler exists.

## Delivery record — Prompt 08 commercial catalogue, billing and provider adapters (2026-12-04, branch `feat/caravan-foundation`)

**Objective.** Make pricing and payments governable before any money moves: a catalogue
that can hold the intended tiers as proposals, an approval path for prices, subscriptions
with an auditable lifecycle, invoices in integer minor units, and provider adapters that
refuse live charges.

**Delivered.**

- Plan catalogue seeded with six proposals (Free, $19, $49, $99, $249, Custom). Paid plans
  and every price stay `proposed` until an operator activates them; only the free plan's
  application limit is live.
- Price approval lifecycle: activation before approval is refused, a submitter cannot
  approve their own price, retiring a live price needs a reason, and every step writes an
  audit event.
- Subscriptions: checkout refuses a plan not on sale or a market without an active price,
  one live subscription per account, activation only when amount and currency match the
  price, cancellation at period end, suspension and reinstatement, complimentary
  revocation, and scheduled plan changes applied at renewal.
- Invoices: totals computed from integer minor units, partial payment tracked, overpayment
  refused, invoices private to their subject, creation gated by `commercial.manage`.
- Provider adapters (Paystack, Flutterwave): amount conversion, HMAC and `verif-hash`
  verification, live checkout refused even with a live key, and a failure recorded when a
  signature does not match.
- Administrative surface `/admin/commercial` plus `/api/v1/admin/prices`,
  `/api/v1/admin/prices/[priceId]` and `/api/v1/admin/subscriptions`.

**Tests.** `tests/unit/commercial-{plans,providers,money,lifecycle,entitlements}.test.ts`;
`tests/db/commercial-{plans,subscriptions,billing,entitlements}.test.ts`. All pass in the
suite totals recorded in ledger §U (U-20).

**Not delivered, deliberately.** No live charge, no provider account, no webhook endpoint
deployed, no invoices emailed, no dunning job. Prices remain proposals.

## Delivery record — Prompt 09 enterprise administration, integrations and governance (2026-12-04, branch `feat/caravan-foundation`)

**Objective.** Give operators a governed console: application and readiness review,
organisation support and invitations, integration state that cannot lie, and audit
reading with independent gates.

**Delivered.**

- `/admin` overview with stored-row counts and permission-derived navigation; entry
  refused when a grant covers no administrative area.
- `/admin/applications` and `/admin/applications/[applicationId]` for the reviewer queue
  and decision workspace; `/admin/readiness` for claim review with a required reason and
  self-review refusal.
- `/admin/organisations` support list (no member personal data) and
  `/admin/security`, `/admin/data-governance` fact pages.
- Organisation self-service: `/organisation`, `/organisation/[organisationId]` with
  members, reports, audit and settings; invitations with hashed tokens, expiry, rotation
  and a single-use acceptance.
- `/admin/integrations` and `/api/v1/admin/integrations*`: catalogue in code, recorded
  state in `integration_records`, connection tests with error categories, production
  approval recorded separately, and downgrade to `DEGRADED` when a credential disappears.
- `/admin/audit` with filters, cursor pagination and CSV export; organisation audit and
  platform audit are separate gates; export additionally requires `data.export`.
- `docs/ENTERPRISE_GOVERNANCE.md` records the permission matrix, independence rules,
  integration rules, audit minimisation and the deliberate gaps.

**Migration.** `drizzle/0023` (integration records, organisation invitations, audit
columns, readiness decision columns, new enum values) and `drizzle/0024`
(`integration_records_connected_requires_success`). Both are applied by the database test
suite; the local development database still reports them as pending until
`npm run db:migrate` is run there.

**Tests.** `tests/db/{admin-overview,audit-read,readiness-review,integration-registry,organisation-invitations}.test.ts`,
`tests/api/admin.test.ts` and `tests/unit/audit-filters.test.ts`. Suite totals: unit + API
471/471 (46 files), database 409/409 (34 files); type, lint, format and build clean.

**Carried forward.**

1. Browser coverage for `/admin/**` and `/organisation/**` (P19 owns the sweep; add at
   least one authenticated admin journey before launch).
2. MFA for operator accounts and read-access auditing (P17).
3. Rate limiting shared across instances (P18).
4. Scheduled provider health checks and credential-expiry warnings (P18).
5. Retention job that acts on the documented policy (P17).

## Delivery record — Prompt 10 final hardening, security and launch readiness (2026-12-04, branch `feat/caravan-foundation`)

**Objective.** Close the security gaps P17 named for this stage — a second factor, a rate-limit
store that survives more than one instance, retention that acts on the policy — and verify the
whole product in a browser before launch readiness is claimed.

**Delivered.**

- Second factor: `src/modules/security/totp.ts` (RFC 6238, ±1 step drift, replay refusal) and
  `src/modules/security/mfa.ts` (AES-256-GCM secret storage, Argon2 recovery codes shown once,
  per-account attempt limit). `MFA_ENCRYPTION_KEY` gates enrolment; `MFA_ENFORCEMENT=required`
  refuses privileged access without a verified factor.
- `/account/security` with `src/components/auth/mfa-panel.tsx`, and
  `/api/v1/account/mfa{,/confirm,/verify,/disable,/recovery}`.
- Shared rate limiting: `src/modules/security/rate-limit-postgres.ts` stores SHA-256 bucket
  digests in `rate_limit_counters`; `RATE_LIMIT_BACKEND` and `RATE_LIMIT_FAIL_MODE` are validated
  configuration, and sensitive buckets fail closed.
- Retention: `src/modules/retention/service.ts` and `scripts/retention-run.ts` record one
  `retention_runs` row per invocation with per-category counts; execution is explicit.
- Readiness and `/status` now report `rateLimit`, `mfa` and `scheduler`, including the backend,
  whether counters are shared, the fail mode and the enforcement mode. `memory` is reported as
  `NOT_CONFIGURED`, never as ready for scale.
- `docs/operations/SECURITY_OPERATIONS.md` records enablement and recovery steps; `docs/SECURITY.md`
  gains the new controls and an honest gap list; `.env.example` documents the new variables.

**Migration.** `drizzle/0025` (user MFA, recovery codes, rate-limit counters, retention runs) —
26 migrations, applied to the local development and test databases; `npm run db:status` reports
`UP_TO_DATE`.

**Tests.** `tests/unit/{totp,rate-limit-policies,health}.test.ts`,
`tests/api/mfa.test.ts`, `tests/db/{mfa,rate-limit-postgres,retention}.test.ts`,
`tests/e2e/security.spec.ts`. Suite totals: unit + API 486/486 (49 files); database 427/427
(37 files); browser 61 passed; authenticated browser 12 passed; type, lint, format and build clean.

**Carried forward.**

1. Enrol operators and set `MFA_ENFORCEMENT=required` once `MFA_ENCRYPTION_KEY` exists outside
   development (P17/P21).
2. Deploy a scheduler for retention and discovery (P18).
3. Browser journeys for `/admin/**` and `/organisation/**` (P19).
4. Frontend completion, responsive sweep and accessibility audit (P19).
5. Hosting, managed PostgreSQL, object storage and email delivery (P21).

## Delivery record — Prompt 11 global source registry, AI review intelligence and live pilot (2026-12-04, branch `feat/caravan-foundation`)

**Objective.** Move discovery from "one Nigerian source, fetched once" to a registry that spans
the product's target audiences, with an AI assistant that can only report what a document says,
and prove the whole path end to end against a live publisher.

**Delivered.**

- Source registry expanded to 41 entries across 15 countries plus global programmes
  (NG 10, GB 4, US 4, CA/AU/NZ 2 each, one each for AE/BR/CL/IN/JP/KR/MX/SA/SG, 8 multi-country).
  30 remain `discovered` until a compliance review is recorded — nothing was activated to make
  the numbers look better.
- Reference geography expanded to 15 countries; Nigeria keeps its 41 administrative regions and
  no city is invented.
- AI review intelligence: `src/modules/intelligence/` (`service.ts`, `repository.ts`,
  `gemini/{client,config,analyse,schema,redact}.ts`), migration `0026` (`ai_invocations`,
  `ai_suggestions`). Every returned claim must carry a quote that exists verbatim in the fetched
  document; anything else is dropped with a reason. The result goes to a reviewer; no code path
  publishes or verifies an opportunity from a model output.
- Ingestion robustness: a run that throws is recorded `failed` with its reason; `startRun`
  reclaims a run abandoned by a dead process after 30 minutes; listing-page navigation, skip
  links and fragments are no longer treated as candidate documents.
- Extraction correctness: label-aware opening/closing dates (read forward from the label),
  plausible-year bounds, `h1` precedence over banner headings, and constraint-safe slugs.

**Migration.** `drizzle/0026_ai_intelligence.sql` — 27 migrations, applied; `npm run db:status`
reports `UP_TO_DATE`.

**Tests.** `tests/unit/{discovery-normalisation,discovery-connectors,intelligence-gemini}.test.ts`,
`tests/db/discovery.test.ts` (run bookkeeping), `tests/api/auth-boundary.test.ts`. Suite totals:
unit + API 509/509 (50 files); database 435/435 (38 files); typecheck, lint and format clean.
Live pilot: `find-a-grant-uk` — 5 retrieved, 5 extracted, 3 drafts, 0 failed.

**P19.1 — Nigerian source governance, reproducible activation and live pilot (2026-12-05).**
Six Nigerian sources were reviewed against their live sites and each decision was written to a
committed manifest, `governance/source-governance.manifest.json`, so the state survives a
rebuild instead of living only in the database (R-185). A source is activated only on
`permitted` terms *and* `permitted` robots findings, both with the URL that was read:

| Source | Decision | Evidence |
|---|---|---|
| `lagos-state-employment-trust-fund` | `active` (restricted: public MSME page only, daily, crawl-delay 10) | privacy policy, no reuse restriction; Drupal robots.txt allows content, disallows admin/search |
| `bank-of-industry` | `active` (restricted: public product pages, weekly) | privacy policy, no reuse clause; WordPress robots.txt allows content |
| `nigerian-export-promotion-council` | `retired` | terms of use prohibit republishing without written permission |
| `smedan` | `blocked` | `robots.txt` returns defacement text instead of directives; site integrity unknown |
| `nitda` | `under_review` | intervention pages describe standing programmes, not dated calls; reuse terms unstated |
| `tetfund` | `under_review` | statutory interventions and the 2019 NRF cycle; applications run through the TERAS portal |

`npm run source:manifest -- plan|apply` replaces manual `source:govern` replay. `plan` writes
nothing and exits non-zero on a refusal; `apply` is idempotent, refuses a stale review, a review
older than `evidenceMaxAgeDays`, a domain allow-list mismatch, an unregistered source and an
approval on prohibited terms, and records the compliance review, retrieval review and audit
event per source. A run now fetches `opportunities_url` rather than `base_url`, so the page a
reviewer approved is the page that is retrieved (W-D13).

Live pilots: `bank-of-industry` 3 retrieved / 3 extracted / 3 drafts, `lagos-state-employment-trust-fund`
1/1/1, no failures, no rejections. The drafts are not usable yet: LSETF's summary is its page
chrome and its tiered amounts stay `ambiguous`; BOI's listing selects news and navigation links,
one with a spurious EUR. BOI is held at a weekly interval with that restriction written in the
manifest (R-189, F-48).

Reproducibility was proved on a fresh database: `db:migrate`, `db:seed`, `db:seed:global`,
`source:govern seed`, then `source:manifest apply --confirm` produced exactly four `active`
sources, 25 review rows and 25 audit events, with no other source touched (W-17).

**Tests.** `tests/unit/discovery-manifest.test.ts` (16), `tests/db/discovery-manifest.test.ts` (13),
plus two listing-URL tests in `tests/db/discovery.test.ts`. Suite totals: unit + API 536/536
(51 files); database 451/451 (39 files); typecheck, lint and format clean (W-20).

**P19.1a — pilot extraction quality (2026-12-05).** Both approved pilot sources were run
against their live pages, the extracted drafts were compared with the pages, and every defect
was fixed at the extractor rather than in the rows: `h1` titles with the caption stripped and
the site suffix removed, a labelled funding type that outranks the keyword scan, a date cue
window that stops at the next label, listing links refused when they leave the allow-list,
policy refusals counted in `rejected_count` instead of `failed_count`, and a chrome-only page
that no longer yields a draft. Existing drafts are re-derived with
`npm run drafts:remediate` — 8 rows updated, all still `draft` (ledger §W).

The container was rebuilt during this stage and the local database was lost. PostgreSQL 17.12
was reinstalled, the 27 migrations and both seeds replayed, both pilot sources reviewed and
activated again, and both pilots re-run: the committed extractor reproduces the recorded counts
(5 and 4 documents, 8 drafts, one policy rejection, no failures) on an empty database (W-15).
The governance decisions that lived only in the database are recorded as R-185; a committed
manifest that `source:govern` can apply is the fix. `docs/DISCOVERY.md` documented `--source`
where the script requires `--slug`, and omitted the `under_review` step activation needs; both
are corrected (W-D12).

**Carried forward (in order).**

1. **P19.1** Closed for the six Nigerian sources named above (two active, one retired, one
   blocked, two under review). The remaining `discovered` sources are reviewed the same way when
   their turn comes: add an entry to the manifest, run `plan`, then `apply`.
2. **P19.2** Landed for both approved Nigerian publishers: article body over navigation, tiered
   amounts modelled with the publisher's labels, hubs and archives refused, evidence clamped.
   **P19.2a** Landed: a page that publishes several calls is split at the publisher's own
   heading, so the Adaptation Fund page now produces one record per REOI with its own text,
   evidence, deadline and application link, and re-ingestion does not merge or duplicate them.
   Evidence: ledger §Z, migration `0029`, `tests/unit/discovery-publisher-sections.test.ts`,
   `tests/db/discovery-publishers.test.ts`. Carried forward: only the BOI rule declares sections
   (Z-L3), and a page that states several calls without a stable heading stays one record (Z-L1).
   **P19.2b** Landed: `drafts:remediate` reads the page with the publisher rule and section by
   section, and replaces a draft's statement rows as one set, refusing a record that has left the
   draft state. Evidence: ledger §AA, `tests/db/draft-remediation.test.ts`.
   **P19.2c** Landed with it: an `award` derives the `grant` instrument, since "award" names money
   being awarded rather than a prize (W-L2, ledger AA-07). Carried forward: W-L8 (a page stating
   several figures leaves the normalised award empty; the statements are shown instead), and the
   command still needs an operator to run it per source (AA-L2).
   Publishing from a Nigerian source stays blocked until its rule is reviewed against the
   draft it produces.
3. **P19.3** Landed: the verified opportunity register. Nine real programmes were researched
   from official funder pages and committed as `governance/opportunity-register.json`, imported
   through a source of their own (`caravan-curated-register`), and turned into drafts with
   evidence claims; three re-discovered records were left as duplicate matches for a reviewer.
   A submission gate (`npm run register:submit`) now decides what a reviewer sees: 13 of 20
   drafts queued, 7 held. The ULTRON command-centre link exists as a read-only, audited feed
   (`GET /api/v1/integrations/ultron/opportunities`) closed unless a service credential is
   configured. Evidence: ledger §X, `CARAVAN_OPPORTUNITY_RESEARCH_REGISTER.md`,
   `docs/integrations/ULTRON_FEED.md`. Carried forward: the three pending duplicate decisions
   (a reviewer action, not a code change), the multi-figure award normalisation (W-L8), and
   `metrics.read` plus signed webhooks for ULTRON (W-L11).
   **P19.3a** Landed as evidence-assisted extraction, not as "AI verification": a claim is kept
   only when its quote is found verbatim in the fetched page, and it carries `explicit`,
   `ambiguous` or `inferred` so a reviewer sees how strong the evidence is. Each call stores the
   prompt version, the provider's token counts, the model actually served and an estimated cost
   from a transcribed rate card; an unpriced model is `COST_UNKNOWN`, never zero. Daily request
   and spend ceilings are read from stored usage before the call, so a restart does not reset
   them, and the per-request limits clamp to safe maxima whatever the environment says. An
   operator console (`/admin/intelligence`, `platform.operate`) shows the provider state, the
   window's spend, suggestion quality and recent failures, and its test button makes one real
   request — it is disabled, with the reason shown, while no key is configured. A seven-case
   harness (`npm run intelligence:evaluate`) reuses the curated register's expectations and
   refuses to fetch a source the governance manifest restricts. Evidence: ledger §Y.
   **Still open (R-205):** no live call has been made here, so latency, real token counts and
   extraction quality are unmeasured. The next step is one run with a key in a non-production
   environment, recording the output of `npm run intelligence:evaluate` and the console's
   spend figure — nothing else in P19.3a is waiting on it.
4. **P19.4** Closed by P19.1a: the pilot drafts created before V-D3/V-D4 were re-derived from
   their pages, so no stale closing date remains (V-L3 → W-10).
5. Then P18 scheduler, P19 browser journeys and frontend completion, P21 hosting and payments.

---

## Delivery record — Stage 5: funding statements, second-person publication and browser journeys (2026-12-03, branch `feat/caravan-foundation`)

This stage closed three items that had been carried forward from earlier records. Nothing was
redesigned; every change is additive to the existing architecture.

1. **W-L8 — multi-figure funding (closed).** A page that states a rate, a pool and a cap no longer
   collapses into one "amount". `opportunity_funding_statements` (migration 0030) stores each
   figure with its own wording, currency, period, basis points, award count and tier label, and
   `src/modules/opportunities/funding-statements.ts` renders them as statements. The remediation
   plan reads the same table, so a restated figure rewrites wording instead of inventing an award.
   Evidence: ledger §AC-01, §AC-10; `tests/unit/funding-statements.test.ts` (14),
   `tests/db/funding-statements.test.ts` (9).
2. **R-116 — second person for publication (closed to MITIGATED).** The reviewer who verified a
   record cannot publish it: `publishOpportunity` refuses with `SECOND_PERSON_REQUIRED`, the
   inspection reports the blocker before submit, and the audit row names both identities.
   Evidence: ledger §AC-02, §AC-03; `tests/db/review-lifecycle.test.ts`.
3. **P19 browser journeys (partly closed).** The suite now signs in. `npm run e2e:accounts` seeds
   a scratch database with an applicant, an outsider, an operator and a reviewer limited to
   `review_queue.read` + `review_opportunity.verify`; `tests/e2e/admin.spec.ts` proves a grant
   opens one area and not others, `tests/e2e/organisation.spec.ts` proves an owner reaches every
   workspace tab and another account gets a 404 for the URL, and `tests/e2e/responsive.spec.ts`
   covers seven routes at seven widths. Two defects were found and fixed: the desktop header
   overflowed between 1024 and 1279 px (now switches at `xl`), and `/admin` and `/account` dropped
   the `?error=` reason from a refused redirect (both now render it). Evidence: ledger §AC-04…§AC-09.

**Still open in P19:** contrast measurement, screen-reader pass, 200% zoom, reduced motion, and a
visual review at intermediate widths (G-05, AC-L2). **Next milestone:** P18 hosted scheduling
(the endpoint and console are ready; provisioning a cron and `DISCOVERY_SCHEDULER_SECRET` is a
deployment decision), then the P21 launch gate.

## Delivery record — P20 privacy, security, accessibility and production-gate evidence (2026-12-05, branch `feat/caravan-foundation`)

**Delivered.** Self-service export and erasure for account holders (`GET /api/v1/privacy/export`,
`POST /api/v1/privacy/delete`, `/account/privacy`) with refusal instead of partial erasure and an
audit record; an adult age attestation enforced at the schema, the API and the form; a security
sweep of all 88 API routes with the response headers read from a production build; an accessibility
gate that measures contrast, 200% text reflow, 24 px touch targets and keyboard operation, which
found and fixed a 2.19:1 danger button and a header that forced horizontal scrolling at 200% text;
legal drafts rewritten to the state of the build.

**Not delivered, deliberately.** No redesign, no admin step-up authentication, no screen-reader
pass, no backup or restore drill, no provider connection, no live billing. The frontend keeps its
existing structure; the only visual changes are the two accessibility fixes and a wrapping header.

**Evidence.** `CARAVAN_VERIFICATION_LEDGER.md` §AD: 1200 tests across 111 files, 137 browser
journeys, build exit 0, migrations 33/33, `npm audit --omit=dev` clean. Risk rows R-215…R-222.

**Next milestone — exact.** P21, the production readiness gate, in this order:

1. **Email delivery.** Connect one transactional provider behind the existing transport interface,
   verify a real sign-up and reset end to end, and only then allow production registration. Until
   this lands, a deployed build cannot complete sign-up.
2. **Staging on the chosen managed PostgreSQL.** Run all 33 migrations there, confirm
   `gen_random_uuid()` and the trigger block survive the provider's settings, then rehearse a
   restore from a provider backup and record the time to recovery (R-88).
3. **Shared rate limiting and MFA enforcement.** Set `RATE_LIMIT_BACKEND=postgres` and
   `MFA_ENFORCEMENT=required` in the staging environment, prove both in the readiness report, and
   add step-up re-authentication for price, integration and publication actions (R-220).
4. **Legal and data-protection sign-off.** NDPC position for Nigeria, ICO fee decision for the UK,
   DPIA for applicant documents, reviewed privacy notice, terms and refund policy.
5. **Document upload, only after 1–4.** MIME and magic-byte validation, size caps, private
   storage, malware scanning, tenant-scoped signed access and an erasure path (R-11, R-83).
6. **Live billing, last.** Provider live-account approval, a written approval record, and
   `BILLING_LIVE_ENABLED` set only after a test-mode end-to-end payment has been demonstrated.

**Blockers.** Provider accounts, legal review, hosting decision and the NDPC/ICO positions are all
outside the repository. Each is listed in `CARAVAN_RISK_REGISTER.md` and in the capability
register's BLOCKED table (B-05, B-06, B-08).

**P21 in-repository work — delivered.** Steps 1 and 3 that can be built without an account are
done:

- Resend adapter with timeout, bounded retry, idempotency key, header-injection refusal and
  `email_deliveries` persistence (recipient digest only). Registration and reset now fail on a
  missing provider account, not on missing code.
- Shared rate limiting hardened: `X-Forwarded-For` is honoured only under
  `TRUST_PROXY_HEADERS=true`, malformed values are discarded, counters survive a restart, and an
  unreachable store fails closed with a distinct error.
- Second factor enforced by default in production, TOTP replay refused by a monotonic step, and
  step-up required for publish, withdraw, verify, reject, `source.manage`, `commercial.manage`,
  `platform.operate` and `data.governance`.
- Database transport is reported by readiness (`TLS` / `INSECURE` / `NOT_CONFIGURED`) and an
  unencrypted production connection blocks the launch decision.
- `npm run db:verify-restore` performs the restore drill's verification half.
- Runbooks: staging deployment, backup and restore, scheduler, incident response, credential
  rotation, access review.

**Still open after that work.** Provider account and verified sending domain; a managed database to
migrate, back up and restore; a scheduler to call `/api/cron/discovery`; legal and data-protection
sign-off; document upload; live billing. Readiness still reports `NO_GO` for launch, and the gate
document records why.

## Global Funding Platform programme — Stages 1 to 8

Sequenced from the Stage 0 baseline at `48efc0e`. Each stage lists the twelve items the master
prompt requires. Stage 1 is the first implementable milestone; nothing after it may start until its
acceptance criteria hold.

### Stage 1 — Data foundations

1. **Objective.** Widen the taxonomy and status model so every later stage can express concessional
   finance, accelerators, sponsorship, incentives and contracts without relabelling a loan as a grant.
2. **Features and modules.** New `financial_instrument` values; `funding_structure` review; stored
   `SOURCE_VERIFIED` and `ELIGIBILITY_REVIEW` states; instrument-to-category mapping rules.
3. **Dependencies.** None beyond the Stage 0 baseline.
4. **Files likely affected.** `src/modules/database/schema/enums.ts`,
   `src/modules/database/schema/opportunities.ts`, `src/modules/discovery/classification/instruments.ts`,
   `src/modules/opportunities/*`, `src/app/opportunities/*`, `drizzle/*.sql` (new migration).
5. **Database changes.** One enum migration adding instrument values; one enum migration adding
   lifecycle states; data migration mapping existing rows; no table drops.
6. **API changes.** Instrument filter vocabulary in `src/modules/search/schema.ts`; no route shape change.
7. **Frontend changes.** Instrument labels and badge copy on listing, detail and filter surfaces.
8. **Security requirements.** None new; migration is additive and reversible by enum re-creation.
9. **Automated tests.** Unit tests for instrument classification and label mapping; db tests for the
   new statuses and transitions; migration test on a fresh database.
10. **Browser tests.** Filter by a new instrument returns matching listings; a loan never renders the
    grant badge.
11. **Acceptance criteria.** `db:status` reaches 36/36; every instrument has a human label and a
    category mapping; no existing row changes instrument silently; the full suite stays green.
12. **External dependencies.** None.

### Stage 2 — Nigeria discovery depth

1. **Objective.** Move from 10 registered Nigerian sources to a governed pack that covers federal
   programmes, DFIs, banks, state funds and export agencies, with proven ingestion end to end.
2. **Features and modules.** Source entries, publisher rules, robots and terms review, scheduler
   activation per source.
3. **Dependencies.** Stage 1 (instruments), source governance manifest.
4. **Files likely affected.** `src/modules/discovery/nigeria-sources.ts`,
   `src/modules/discovery/publishers/rules/*`, `governance/source-governance.manifest.json`.
5. **Database changes.** Data only, through the manifest replay; no schema change.
6. **API changes.** None.
7. **Frontend changes.** Country coverage on `/status` reflects the active set.
8. **Security requirements.** Terms and robots compliance per source; no bypass of access controls.
9. **Automated tests.** Parser tests per publisher rule; db test that an inactive source is never fetched.
10. **Browser tests.** A published Nigerian listing opens and shows its evidence and last-checked date.
11. **Acceptance criteria.** At least 8 active Nigerian sources with a recorded review decision each;
    every published listing traceable to a fetched page; stale listings expire.
12. **External dependencies.** Legal review of each source's terms; network access at run time.

### Stage 3 — Search, applicant experience and documents

1. **Objective.** Make the catalogue usable end to end: explained matches, saved work, and documents
   that can actually be uploaded.
2. **Features and modules.** Match explanation, per-field evidence display, object storage, upload
   validation, scam indicators.
3. **Dependencies.** Stage 1 taxonomy; a storage bucket.
4. **Files likely affected.** `src/modules/assessment/*`, `src/modules/applications/*`,
   `src/modules/storage/*` (new), `src/app/applications/*`, `src/app/opportunities/[slug]/*`.
5. **Database changes.** Document storage metadata columns and a `document_scans` table.
6. **API changes.** Upload and download routes with signed URLs; scan status endpoint.
7. **Frontend changes.** Readiness workspace upload control; evidence panel on detail pages.
8. **Security requirements.** Type and size validation, malware scanning, per-tenant isolation,
   signed short-lived URLs, no public bucket.
9. **Automated tests.** Upload rejection matrix; tenant isolation; eligibility explanation unit tests.
10. **Browser tests.** Upload a document, see it in the checklist, confirm another account cannot.
11. **Acceptance criteria.** A checklist item can move from `blocked` to `provided` only after a scan
    passes; no cross-account document access; match explanation names the satisfied rule.
12. **External dependencies.** Object storage provisioning; a scanning service.

### Stage 4 — AURIELA

1. **Objective.** A grounded assistant that answers from CARAVAN records and cites official sources.
2. **Features and modules.** Retrieval layer, prompt with untrusted-content framing, chat UI,
   conversation persistence, retention and deletion, rate limits.
3. **Dependencies.** Stage 3 evidence display; Gemini credentials; cost caps.
4. **Files likely affected.** `src/modules/assistant/*` (new), `src/modules/intelligence/gemini/*`
   (reuse client, budget, redaction), `src/app/api/v1/assistant/*`, a floating chat component.
5. **Database changes.** `assistant_conversations`, `assistant_messages`, citation rows.
6. **API changes.** `POST /api/v1/assistant/messages`, `GET /api/v1/assistant/conversations`.
7. **Frontend changes.** Persistent bubble, panel, history controls, citation links.
8. **Security requirements.** Prompt-injection defences, no document exfiltration, PII redaction,
   per-user rate limits, audit of tool calls.
9. **Automated tests.** Grounding tests with injected analyser; refusal when evidence is missing;
   injection corpus.
10. **Browser tests.** Ask about a seeded opportunity and receive a cited answer; delete history.
11. **Acceptance criteria.** Every opportunity-specific answer carries a source URL and a
    last-verified date or says it cannot; no answer without a citation is presented as fact.
12. **External dependencies.** Gemini API key and quota; legal review of the privacy notice.

### Stage 5 — Funder, corporate and public-sector workspaces

1. **Objective.** Let verified funders publish programmes, and let corporate and public bodies work
   with the approval structure they require.
2. **Features and modules.** Funder verification, programme publishing, review queue, extra roles.
3. **Dependencies.** Stage 1 taxonomy; Stage 2 governance.
4. **Files likely affected.** `src/modules/organisations/*`, `src/modules/funders/*` (new),
   `src/modules/authz/*`, `src/app/admin/funders/*`, `src/app/funder/*`.
5. **Database changes.** `funder_programmes`, `funder_verifications`, extended `membership_role`.
6. **API changes.** Programme CRUD restricted to verified funders; admin verification endpoints.
7. **Frontend changes.** Funder dashboard, programme editor, admin queue.
8. **Security requirements.** Publisher impersonation prevention, mandatory verification before
   publication, audit trail on every state change.
9. **Automated tests.** A non-verified organisation cannot publish; role matrix tests.
10. **Browser tests.** Funder submits a programme, admin verifies, listing appears.
11. **Acceptance criteria.** No programme is published without a recorded verification decision.
12. **External dependencies.** Legal review of funder terms; a dispute process.

### Stage 6 — African and global expansion

1. **Objective.** Add country packs with real eligibility rules rather than marketing claims.
2. **Features and modules.** Per-country source packs, eligibility rules by residency and
   incorporation, localisation of dates and currency display.
3. **Dependencies.** Stages 1–2 patterns; Stage 3 filters.
4. **Files likely affected.** `src/modules/discovery/<country>-sources.ts`,
   `src/modules/assessment/rules/*`, `src/app/opportunities/*`.
5. **Database changes.** Eligibility rule rows per country; no schema change expected.
6. **API changes.** Country filter vocabulary.
7. **Frontend changes.** Country selector, eligibility explanation.
8. **Security requirements.** Same as Stage 2 per source.
9. **Automated tests.** Eligibility matrix per country; parser tests per new source.
10. **Browser tests.** A Ghana-eligible opportunity is visible to a Ghana profile and excluded for a
    profile that does not qualify.
11. **Acceptance criteria.** Each new country has at least 3 active sources and a published
    eligibility rule set.
12. **External dependencies.** Per-country legal review.

### Stage 7 — Commercial and operational readiness

1. **Objective.** A deployable, observable, costed platform with honest readiness reporting.
2. **Features and modules.** GCP hosting, managed PostgreSQL, object storage, scheduler, secrets,
   Cloudflare DNS and WAF, staging and production separation, cost model.
3. **Dependencies.** Every prior stage; owner approval to incur cost.
4. **Files likely affected.** `.github/workflows/*`, `docs/operations/*`, `src/app/api/health/*`.
5. **Database changes.** None; migrations run per environment.
6. **API changes.** None.
7. **Frontend changes.** `/status` reflects real environment state.
8. **Security requirements.** Least-privilege service accounts, secret manager, TLS everywhere,
   WAF rules, backup policy, restore drill.
9. **Automated tests.** Smoke tests against staging; restore verification.
10. **Browser tests.** Full suite against staging.
11. **Acceptance criteria.** Staging green end to end; restore drill recorded; cost model signed off.
12. **External dependencies.** GCP project and billing; Cloudflare zone; domain.

### Stage 8 — Independent verification

1. **Objective.** An evidence-based go/no-go, not a self-assessment.
2. **Features and modules.** Security review, data-quality audit, accessibility manual pass, load
   test, incident drill.
3. **Dependencies.** Stage 7.
4. **Files likely affected.** Audit registers only.
5. **Database changes.** None.
6. **API changes.** None.
7. **Frontend changes.** None.
8. **Security requirements.** External review of the threat model and the new surfaces.
9. **Automated tests.** Load and soak tests at the agreed target.
10. **Browser tests.** Cross-browser matrix.
11. **Acceptance criteria.** Every gate in the master prompt has an evidence link; unresolved items
    are listed as blockers rather than omitted.
12. **External dependencies.** Reviewer availability.

### First milestone to approve

Stage 1 only: the taxonomy and lifecycle migration. It is additive, reversible, needs no external
account, and unblocks every later stage. Approval to begin should be explicit, because it changes a
database enum that existing rows depend on.
