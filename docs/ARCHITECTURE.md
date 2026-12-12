# CARAVAN — Architecture

## 1. Repository baseline (start of milestone 1)

| Item              | Value                                                         |
| ----------------- | ------------------------------------------------------------- |
| Branch            | `main`                                                        |
| Commit            | `f38fcf5040e08980fffe1e72a2027430430ab7bd` ("Initial commit") |
| Remote            | `https://github.com/epejuwon-sketch/Caravan.git`              |
| Files             | `README.md` only (9 bytes: `# Caravan`)                       |
| Clone             | shallow (`git rev-parse --is-shallow-repository` → `true`)    |
| Toolchain present | Node.js 24.22.3, npm 12.2.2, no PostgreSQL server             |

There was no existing framework, dependency or code to preserve, and nothing was imported from the
previous CARAVAN codebase. Everything below was created in this milestone.

## 2. Technology decisions

| Decision               | Choice                                                                   | Why                                                                                                                                                       |
| ---------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Language               | TypeScript 5.9 (strict, `noUncheckedIndexedAccess`)                      | Type safety at every boundary; ecosystem alignment with the chosen framework                                                                              |
| Framework              | Next.js 16.5.1 App Router                                                | Server components keep database access off the client, give a first-class route/middleware story, and support the future admin surfaces in one deployable |
| UI runtime             | React 19.3.1                                                             | Required by Next 16; server components avoid shipping domain logic to the browser                                                                         |
| Styling                | Tailwind CSS 4.3.5 with `@theme` tokens                                  | Design tokens in one place, no CSS-in-JS runtime, small production CSS                                                                                    |
| Database               | PostgreSQL 17                                                            | Correct fit for relational ownership rules, enums, check constraints, JSONB audit metadata and array filters on applicant types                           |
| Data access            | Drizzle ORM 0.45.4 + drizzle-kit 0.31.11                                 | Typed schema as the single source of truth, plain SQL migrations that can be reviewed and run without an ORM runtime                                      |
| Validation             | Zod 4.6.7                                                                | One schema drives URL parsing, API input validation and publish gating                                                                                    |
| Unit/integration tests | Vitest 5.1.2                                                             | Fast TS-native runner; integration tests execute the real migration SQL on PGlite (PostgreSQL compiled to WASM) so no external service is needed in CI    |
| Browser tests          | Playwright 1.66.0                                                        | Real browser, accessibility-oriented role selectors, runs against the production build                                                                    |
| Lint/format            | ESLint 10 flat config (`eslint-config-next` + TypeScript) and Prettier 3 | Consistent, enforceable standards without a custom toolchain                                                                                              |

Rejected alternatives: a separate Express API (duplicates Next's routing and adds a second
deployment for no milestone-1 benefit); Prisma (viable, but Drizzle's SQL-first migrations and
check-constraint support fit the governance requirements more directly); client-side data fetching
(moves authorisation decisions into the browser, which the security model forbids).

## 3. Runtime shape

```
Browser ──HTTP──▶ Next.js (App Router, server components)
                     │
                     ├─ src/modules/*      domain logic (no React)
                     └─ src/server/db/*    Drizzle client ──▶ PostgreSQL
```

- Pages are server components. They call module services, never the database directly from
  components.
- `src/components/*` is presentation only: props in, markup out, no queries and no authorisation
  decisions.
- `src/lib/*` is framework-free (money, dates, the app's own absolute URL) and safe to import
  anywhere. `src/lib/app-url.ts` is the only place the origin for self-built links is chosen.
- `src/server/db/*` owns the schema, the connection pool and migrations.

## 4. Module boundaries

| Module          | Responsibility                                                                                                                                             | Must not                                            |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `identity`      | Password hashing, sessions, CSRF, rate limits, platform/organisation roles and the permission matrix                                                       | Render UI; contain business rules for organisations |
| `discovery`     | Parse and validate untrusted search params                                                                                                                 | Query the database                                  |
| `opportunities` | Repository queries, catalogue service, validation, lifecycle state machine, publication blockers, revisions, staff service, labels                         | Render UI                                           |
| `taxonomy`      | Category tree and funding-type vocabulary management, cycle checks                                                                                         | Render UI; publish opportunities                    |
| `auriela`       | Provider-agnostic assistant contract, honest availability                                                                                                  | Call a provider or expose credentials               |
| `audit`         | Audit-event writing and metadata redaction                                                                                                                 | Store secrets or document contents                  |
| `billing`       | Plan catalogue and intended entitlements                                                                                                                   | Charge, invoice or grant entitlements               |
| `notifications` | Email composition and provider selection (no provider yet; dev outbox)                                                                                     | Claim delivery that did not happen                  |
| `organisations` | Organisation lifecycle, memberships, invitations, role rules, isolation checks                                                                             | Render UI; grant platform roles                     |
| `provider`      | Provider accounts, verification, programmes, provider-side applications, partner grants, institution overview                                              | Publish a record; move money; send email            |
| `security`      | Per-request content security policy and nonce generation                                                                                                   | Decide authorisation; read business data            |
| `olaji`         | Security events, audit translation, deterministic risk policies, findings, cases, alerting, outbound delivery, security operations reads                   | Restrict or suspend anyone; call an AI provider     |
| `operations`    | Scheduled upkeep: lapsed deadlines, overdue verification, expired proposals, purge of expired sessions, codes, nonces, buckets and expired security events | Serve requests; own business rules it can reuse     |

Dependency direction: `app` → `modules` → `server/db` and `lib`. Modules never import from `app`
or `components`, and no module imports another module's internals — only its public functions.

Planned modules that do not yet exist as code (created in their milestones): analytics and the
integration interfaces for A.E. (milestone 13).

`operations` composes services that already exist (`expireDueOpportunities`,
`markOverdueVerificationsStale`, `expireProposedActions`) and adds only the purge steps nothing else
owns. It is invoked by an operator scheduler (`npm run maintenance:run`) because the deployment has
no background worker; there is no in-process timer that would silently not run in a multi-instance
deployment.

## 4a. Identity and organisation architecture (milestone 2)

```
Form (client component)
  └─ server action (src/app/actions/*)      CSRF check → service call → cookie/redirect
       └─ module service (src/modules/*)    authorisation + validation + audit + transaction
            └─ Drizzle (src/server/db/*)    parameterised SQL
```

- **Sessions.** `createSession` generates a 32-byte opaque token, stores only its SHA-256 hash plus
  an idle deadline and an absolute deadline, and sets an `httpOnly`, `sameSite=lax`, `secure` (in
  production) cookie. `resolveSession` hashes the presented token, loads the row and the account,
  rejects revoked/expired rows and inactive accounts, and slides the idle deadline forward without
  ever passing the absolute cap.
- **CSRF.** Double-submit: the proxy seeds a `caravan_csrf` cookie; each form carries a hidden field
  copied from it; `guardCsrf` compares them with a constant-time comparison before any mutation.
- **Rate limiting.** `rate_limit_buckets` is a fixed-window counter keyed by rule and identifier
  (email or IP hash). The increment and window rollover are one `insert … on conflict do update`
  statement, so concurrent instances cannot exceed the limit.
- **Authorisation.** Services never trust an id from the client. `authorizeOrganisation(actor, id,
permission)` reads the actor's database-loaded memberships, and every organisation query filters
  by that id, so a forged identifier resolves to "not found" rather than another organisation's data.
- **Route protection.** `src/proxy.ts` (Next 16's renamed middleware) only does UX work: seed the
  CSRF cookie and redirect cookie-less visitors away from `/account`, `/organisations`,
  `/invitations` and `/admin`. It is not an authorisation decision; each page re-checks the session.
- **Platform roles.** Owner is granted only by the audited `auth:bootstrap-owner` CLI. Owners assign
  member/reviewer/admin from `/admin/roles`; nobody can change their own role or grant owner.

## 4b. Funding intelligence architecture (milestone 3)

```
src/app/admin/opportunities        server components: queue, create, detail, history
src/app/actions/opportunity-actions.ts   CSRF → authorise → service → revalidate
src/modules/opportunities/
  lifecycle.ts        pure state machine: transitions, editable states, critical fields
  validation.ts       Zod input schemas, eligibility vocabulary, publishBlockers()
  admin-service.ts    staff use cases: create, update, submit, review, verify, withdraw, expire
  revisions.ts        append-only opportunity history
  repository.ts       public reads only (published, verified, not deleted)
src/modules/taxonomy/
  validation.ts       category and funding-type input schemas
  service.ts          category tree CRUD with cycle detection; funding-type vocabulary
```

Decisions worth knowing:

- **Lifecycle is data, not UI.** `lifecycle.ts` is a pure table of transitions. Services ask it what
  is allowed; pages ask it which buttons to render. Neither re-implements the rules.
- **Blockers are computed.** `publishBlockers()` receives the record plus its requirement count and
  returns a list of human-readable reasons. Approval refuses while the list is non-empty, and the
  same list is shown to the reviewer.
- **Critical edits reopen review.** Changing a source fact on a published record moves it to
  `in_review` and marks verification `stale` inside the same transaction, so the catalogue cannot
  show a record whose facts changed after verification.
- **Two histories.** `opportunity_revisions` is the domain history shown to staff; `audit_events` is
  the security trail. Both are written by the same service call.
- **Deadlines are wall-clock plus a zone.** The form collects the time the provider states and
  `src/lib/datetime.ts` converts it to UTC with the record's IANA zone, so a Lagos deadline is not
  silently shifted by the server's own timezone.
- **Currency is per record.** Amounts are exact decimals with a currency code; nothing assumes the
  naira, and a programme budget can use a different currency from the award.

## 4c. Discovery architecture (milestone 4)

```
src/app/opportunities/(catalogue)/page.tsx   searchParams → parse → service → render
src/app/opportunities/[slug]/page.tsx        full public record + provenance panel
src/components/catalogue/
  filter-form.tsx   server-rendered GET form (works without JavaScript)
  filter-panel.tsx  grouped facets; pure links, no client state
  active-filters.tsx  removable chips for every applied filter
  sort-select.tsx   GET form that preserves the other filters
  pagination.tsx    numbered pages with rel=prev/next
src/modules/discovery/
  search-params.ts  the whole public vocabulary: parse, serialise, build links
  labels.ts         display labels for statuses, sorts and funding models
src/modules/opportunities/
  repository.ts     searchPublishedOpportunities(): filters, ranking, paging, totals
  catalogue.ts      outcome mapping (ok | unconfigured | unavailable | not_found)
```

Decisions worth knowing:

- **URL is the state.** Every filter, sort and page lives in the query string, so a view can be
  shared, bookmarked and crawled. The form is a plain `GET` form; the whole catalogue works with
  JavaScript disabled.
- **Parsing is total, not optimistic.** `parseCatalogueSearchParams` never throws. It drops values
  that are not in the vocabulary (unknown funding type, malformed country code, bad date) and
  returns the list of keys it rejected, which the page renders as a visible warning. Nothing invalid
  reaches the database.
- **Amount filters require a currency.** Comparing amounts across currencies would be a lie, so a
  min/max without a currency is rejected with an explanation instead of silently ignored.
- **Unknown is not zero.** Amount filters, amount sorting and the "Not stated" panel all treat a
  missing figure as missing. A record with no published amount never matches an amount filter and
  always sorts last.
- **Search is index-backed.** `opportunities.search_vector` is a generated weighted `tsvector`
  (title and summary A, description B, eligibility summary C) with a GIN index. User input is
  tokenised into `term:*` prefix queries; every tsquery operator is stripped, so `!`, `&`, `|` and
  parentheses cannot change the query's meaning.
- **Provider and category names are resolved first.** The term is matched against the small
  reference tables, then the resulting ids are OR-ed with the text predicate. Passing ids (rather
  than an ILIKE join) lets the planner build a bitmap OR over the GIN and btree indexes instead of
  scanning every opportunity. Measured on 20,000 rows: full-text search 1.97 ms, text-or-provider
  1.76 ms, both via index scans.
- **Ranking is explicit.** `ts_rank_cd × 4` plus boosts for a title, provider or category match, so
  an exact provider hit is not buried under a long description that merely mentions the word.
- **Filtering happens in SQL, counting too.** The list and the total come from the same predicate,
  so "showing 1–24 of 87" is always derived from the rows that exist.
- **Crawl rules follow content, not vanity.** Filtered or paginated views send `noindex, follow`
  and a canonical URL without query parameters; the unfiltered first page is indexable.
- **Detail pages state what is missing.** A record without an amount, deadline, provider,
  requirements or document list says so in a "Not stated in this record" panel instead of leaving
  blank fields that look like zero or "not applicable".

## 4d. Matching architecture (milestone 7)

```
src/app/profile/page.tsx                     personal applicant profile
src/app/organisations/[slug]/profile/page.tsx  organisation applicant profile
src/app/matches/page.tsx                     ranked recommendations + filters
src/app/matches/[slug]/page.tsx              requirement-by-requirement explanation
src/app/actions/eligibility-actions.ts       CSRF → authorise → service → revalidate
src/modules/profiles/
  validation.ts   form coercion: strings in, typed optional values out
  service.ts      load/save/delete a profile, scoped to the user or the organisation
  reference.ts    country and region lookups
src/modules/eligibility/
  evaluate.ts     pure rules: one verdict per requirement, plus outcome and score
  labels.ts       applicant types, business stages, verdicts, outcomes
  recommend.ts    rank published records for a profile (no writes)
  service.ts      saveMatch / explainMatch / matchForOpportunity (writes + audit)
src/modules/workspace/
  saved.ts        saved opportunities (shortlist)
src/modules/auriela/
  contract.ts     MatchContext travels with GroundedRequest
  prompt.ts       authoritative EVALUATION block + "do not recalculate" instruction
```

Decisions worth knowing:

- **Evaluation is pure and total.** `evaluateOpportunity(opportunity, requirements, profile)` takes
  plain data and returns plain data; it never reads the database, never throws and never writes.
  Services fetch, call it, then decide whether to persist.
- **The engine can only answer from stated facts.** Every rule returns `unknown` when the profile
  lacks the field, and `needs_review` when the comparison itself is unsafe (free text, another
  currency, an unrankable qualification). A missing field is never a failure and never a zero score.
- **Derived rules fill silence, they do not override statements.** Applicant type and country are
  evaluated from the record's own columns only when no explicit requirement of that kind exists.
  An empty `applicant_types` array means "not stated", so nothing is assumed.
- **Ranking is deterministic.** Outcome order first (meets, unknown, needs review, conflicts), then
  score, then the soonest deadline. No learned ranking, no hidden signals.
- **Pages never write.** Persisting an evaluation requires an explicit save or explain action, both
  rate-limited and audited. Rendering `/matches` is a read.
- **AURIELA explains, it does not decide.** The stored verdicts travel as a `MatchContext` inside an
  authoritative block; the prompt forbids recalculating or contradicting them, and the answer is
  still validated against the one record it explains.

## 4e. Billing architecture (milestone 11)

`src/modules/billing/` is layered so no layer reaches past its neighbour:

1. **Catalogue and rules** — `plans.ts`, `lifecycle.ts`, `entitlements.ts`, `capabilities.ts` are
   pure or database-read-only. They decide what a plan is, what it grants and how each capability
   is named in the interface.
2. **Records** — `invoices.ts` and `subscriptions.ts` write invoices, attempts and subscription
   state. They take an actor and a scope, authorise first, and write an audit event in the same
   transaction.
3. **Payments** — `payments/contract.ts` is the only interface the system uses. `paystack.ts` and
   `stub.ts` implement it; `config.ts` resolves one provider or a reason. `apply.ts` applies a
   verified transaction; `webhooks.ts` stores deliveries and reconciles.
4. **Allowances and usage** — `usage.ts` owns the counters and the concurrency guards;
   `allowances.ts` decides whose counter a member's action draws from and exposes
   `loadUsageSummary()`. Enforcement lives in the module that owns the records (saved
   opportunities, applications, invitations, AURIELA), never in a UI component.
5. **Access** — `access.ts` scopes reads to a user or organisation, so pages cannot skip a check.
6. **Surfaces** — `/pricing` (public), `/billing`, `/billing/plans`, `/billing/invoices`,
   `/organisations/[slug]/billing`, `/admin/billing`, `GET /api/account/usage` and
   `POST /api/webhooks/payments/[provider]`. Pages load through `overview.ts` and mutate only
   through `billing-actions.ts`. `enquiries.ts` handles the public Contact Sales form.

The dependency direction is one-way: surfaces → access/services → payments → catalogue. Nothing in
the catalogue knows about invoices, and the provider contract knows nothing about entitlements.

## 4f. Security intelligence architecture (OLAJI milestone 1)

OLAJI is a separate module (`src/modules/olaji/*`) with one database namespace and no write path
into any other module's tables.

```
audit_events ──(AUDIT_EVENT_MAP, idempotent)──> security_events ──> security_event_processing
                                                      │
                                     (deterministic policy) ──> risk_findings ──> risk_finding_evidence
                                                      │                  │
                                    abuse.observation_pressure      security_cases
```

Decisions that later milestones must keep:

- **The audit trail stays the system of record.** OLAJI translates it instead of asking every module
  to report the same action twice. Two records of one action can disagree; one cannot.
- **Intake is a closed vocabulary.** `catalogue.ts` admits a category/type pair or rejects it. A
  new observation is a deliberate edit there, with its retention rule, not a free-text string.
- **Evaluation is deterministic and repeatable.** Findings are keyed on rule + subject + window, so
  a repeated pass inserts nothing. There is no model, no score and no randomness in the decision.
- **Severity and confidence are separate columns.** Impact if true, and certainty that it is true,
  answer different questions and must not be collapsed into one number.
- **Evidence is a pointer, not a copy.** `risk_finding_evidence` joins to the event, so a reviewer
  reads the same record the rule saw, and a retention purge removes the link rather than leaving a
  stale duplicate.
- **A restriction is never automatic.** The outcome vocabulary can express one, no shipped policy
  grants it, and the evaluator requires a grant, named evidence and prior human review.
- **Authorisation lives in the module.** `access.ts` is called by the services themselves, so a
  future API route or job cannot bypass the check that the page performs.
- **Detection reads stored rows, never a live system.** `baselines.ts` counts a subject's own
  events; `anomalies.ts` compares one window against that history; `risk.ts` counts absolute
  thresholds. All three are pure over the database, so a pass can be repeated and a reviewer can
  recompute any number by hand.
- **A rule's identity is its policy key.** `security_rule_settings` stores only `enabled` and the
  reason, keyed on `olaji.<area>.<name>`; the thresholds stay in code with the policy version that
  raised each finding.
- **The report is a read model.** `intelligence.ts` composes counts for `/admin/security/intelligence`
  and its CSV export. It writes nothing except the export audit event, and it withholds a per-rule
  breakdown below the aggregate cohort threshold.

## 4g. Outbound delivery architecture (OLAJI milestone 5)

Alerting needed a way out of the application without any surface overstating what happened. The
shape is the same provider pattern the billing module already uses, applied to notifications.

```
alert-workflow ──plan (same transaction)──> security_deliveries ──claim──> channels/*.ts adapter
        │                                        │                            │
        └── acknowledge/resolve ──cancel─────────┘                            │
                                                                              ▼
provider webhook ──signature check──> security_delivery_receipts ──> delivered
```

- **The adapter contract is the boundary.** `channels/contract.ts` is a `send(message, context)`
  returning accepted/retryable/reason. A provider is an adapter, never a configuration value; adding
  one does not touch planning, retrying or the UI.
- **Credentials are read from the environment, per send.** Nothing writes a key to the database, so
  a dump cannot send mail. `resolveProvider` reads env only and never mutates it.
- **A row is the unit of truth.** No row, no attempt. `accepted` means the provider took the
  message; only a signed receipt may say `delivered`. The vocabulary is chosen so that no screen can
  accidentally claim more.
- **Claims are conditional updates.** Two workers cannot send the same row, and a crashed worker's
  row is recoverable rather than stranded.
- **Failures are isolated.** One channel failing marks only its own row; the in-app notification is
  written before any external attempt, so an unreachable phone cannot make an alert invisible.
- **Messages are built from a narrow fact set.** `channels/messages.ts` never receives a finding,
  evidence or subject, so private investigation content has no path into an email or SMS.
- **Receipts are verified over the raw body.** A provider without a signature scheme is not
  accepted; an unmatched or duplicate receipt is stored, not discarded, so reconciliation is
  possible.
- **Every dashboard figure is a live query.** No aggregate table, no cached score, no placeholder.

## 5. Rendering and failure strategy

- The catalogue and home status panel are `dynamic = 'force-dynamic'`: they must reflect live
  database state, never a stale build-time snapshot.
- Database access failures are mapped to explicit outcomes — `unconfigured`, `unavailable`,
  `not_found` — and each renders a different honest message. A missing `DATABASE_URL` is never
  presented as "no opportunities exist".
- Error details stay server-side. Client error boundaries log only the Next.js digest.
- Unknown or unpublished opportunity slugs render the 404 page with a real HTTP 404 status.
  The catalogue's `loading.tsx` lives inside the `(catalogue)` route group so its Suspense
  boundary does not wrap the detail route; otherwise the response streams before `notFound()` is
  thrown and the status would be 200.
- Loading states are real skeletons, not fabricated content.

## 6. Security boundaries (summary)

Server-side authorisation, organisation-scoped checks, validated inputs, parameterised SQL,
salted IP hashing for audit, redaction of credential-like metadata, security headers, and a
publication gate enforced in both code and the database. Full detail in
[SECURITY.md](SECURITY.md).

## 7. Extensibility

- **New funding types / applicant types**: additive enum values plus labels; no schema redesign.
- **New countries/currencies**: reference data rows; `is_launch_market` controls rollout.
- **New markets**: add region, country and currency rows, then enable discovery filters; no code
  change required for data, only for locale copy.
- **New AI provider**: implement `FundingIntelligenceProvider` and register it behind
  `getAurielaAvailability`; the interface and rules already exist.
- **A.E. integration**: an authenticated API layer is planned; see
  [AE_INTEGRATION_CONTRACT.md](AE_INTEGRATION_CONTRACT.md).
- **Billing**: plan catalogue and `subscription_plans` table exist; provider, subscriptions and
  entitlements are milestone 11.

## 8. Known limitations (end of milestone 4)

Discovery:

- Search covers title, summary, description and eligibility summary, plus provider and category
  names. It does not search requirement text, documents or provider descriptions.
- Trigram indexing for mid-word matching is not installed: `pg_trgm` is unavailable in PGlite, which
  the test suite runs on. Prefix search covers the common case; a trigram index is a production-only
  optimisation to revisit when the catalogue outgrows the current plan.
- Facet counts are not shown next to each filter option yet; facet lists come from the visible
  catalogue but are not narrowed by the current selection.
- Region, funding model, provider and currency are single-select; funding types, categories,
  countries and applicant types accept multiple values.

Carried over from earlier milestones:

- No email provider is implemented. Verification, reset and invitation messages are only stored in
  `dev_email_outbox` when `ALLOW_EMAIL_OUTBOX=true`; otherwise the UI states that nothing was sent.
  A provider lands with notifications (milestone 8).
- Platform owner access requires the CLI bootstrap step; there is no self-service owner creation by
  design.
- Account suspension is enforced in the service layer and covered by integration tests, but the
  administration console that exposes it arrives in milestone 9.
- Two-factor authentication, passkeys and SSO are not implemented.
- The rate limiter is database-backed and therefore adds one statement per guarded action; a shared
  cache (Redis) is a later optimisation, not a requirement.
- Content-Security-Policy allows inline scripts because Next injects its bootstrap script without
  a nonce. A nonce-based policy is scheduled for the hardening milestone.
- No object storage exists; `documents` holds metadata only and uploads are not enabled.
- The integration test suite runs on PGlite (PostgreSQL 17-compatible). Migrations were also applied
  to a real PostgreSQL 17.12 server, where the query plans in this document were measured.
- Opportunity records can only be created by staff. There is no provider self-service portal yet
  (milestone 10) and no bulk ingestion (milestone 5); records are entered by hand from a verified
  source.
- `funding_providers` and `opportunity_sources` have no management UI yet. Rows are created by
  migration seed or SQL; the record form only selects existing rows, and publication is blocked
  without a source.
- The expiry sweep is a staff-triggered action on the record page. A scheduled job arrives with the
  automation milestone (14).
- Eligibility `structured` values are validated but not yet evaluated; matching is milestone 7.
- AURIELA's `ai_summary` column exists, but nothing generates summaries until milestone 6, and
  generated text never affects verification or publication.

## 8a. Performance baseline (milestone 14)

Measured on PostgreSQL 19.0 against 20,000 opportunities (18,000 published), 30,000 applications,
60,000 notifications, 100,000 audit events and 20,000 replay nonces, using the real module functions
rather than hand-written SQL:

| Path                                      | Median |
| ----------------------------------------- | ------ |
| Catalogue, default deadline sort, page 1  | 8 ms   |
| Catalogue, text query                     | 4.5 ms |
| Catalogue, page 40 (deep offset)          | 7 ms   |
| Catalogue, country + funding + applicant  | 4 ms   |
| Catalogue analytics (8 aggregate queries) | 40 ms  |
| Notifications list / unread count         | 0.6 ms |
| Organisation application list             | 1.6 ms |
| Audit event list, newest 100              | 0.4 ms |

The catalogue already carries the indexes these plans need (weighted GIN search vector, partial
indexes for the two default orderings, an expression index for highest award), so no index was
added on speculation. The one real defect the measurement exposed was an N+1 on the platform
integrations list: two count queries per principal. It now issues two grouped queries
(`countClientActivity`), which took the 301-principal page from 110 ms to 2.8 ms.

## 8b. Operational surfaces (milestone 15)

- `GET /api/health` is the probe a load balancer or uptime monitor polls. It is unauthenticated and
  deliberately minimal: `{"status":"ok|unavailable","checks":{"database":"ok|unconfigured|unavailable"}}`,
  `no-store`, 200 when the process answers, 503 when a configured database does not. It never names
  the host, the build or a credential. An unconfigured database is a 200, because the app is
  designed to run honestly without one.
- The authenticated `/api/v1/health` remains the _integration_ health endpoint: it reports the state
  of a specific principal and is part of the A.E. contract, not infrastructure monitoring.
- `npm run maintenance:run` is the scheduled upkeep job (expiry, stale verification, expired
  sessions, tokens, nonces, idempotency rows, rate-limit buckets). It is safe to run repeatedly.

## 9. Verification evidence

Milestone 1: 63 unit tests, 15 database integration tests, 9 browser tests without a database,
13 with a database, production build, schema verification against PostgreSQL 17.

Milestone 3 adds unit coverage for the lifecycle state machine, publish blockers, financial and
eligibility validation, wall-clock deadline conversion and funding vocabulary, plus PGlite
integration tests for authorisation, draft creation, slug collisions, review, verification,
withdrawal, expiry, revalidation on critical edits, structured eligibility, taxonomy cycles and the
audit trail. Browser coverage publishes a record end to end and then withdraws it.

Milestone 4 adds the discovery layer: 27 parser unit tests, 11 query-helper unit tests, 39 PGlite
integration tests (visibility, search, every filter, sorting, pagination, facets, detail reads) and
13 browser tests covering search, filters, sorting, invalid-filter reporting, crawl rules, the
detail page and the 404 for unpublished records. Query plans were measured on PostgreSQL 17.12 with
20,000 synthetic rows: full-text search 1.97 ms (GIN bitmap scan), text-or-provider 1.76 ms (bitmap
OR over the GIN and provider indexes), highest-award sort 0.04 ms (expression index), deadline sort
0.18 ms (partial index).

Milestone 2 adds 36 unit tests (password hashing and policy, tokens, CSRF, session policy, rate
limit keys, invitation validation, database client pooling) and 41 PGlite integration tests (auth
lifecycle, password reset, email verification, rate limiting, platform roles, organisation
isolation, invitations, role rules, owner protection), plus 7 browser tests covering registration,
sign-in, sign-out, cross-organisation denial, invitation binding, last-owner protection and
"sign out everywhere".

Milestone 15 is the release audit: every gate re-run from a clean tree (65 test files / 873 unit and
integration tests, 71 browser tests plus 4 against a stubbed AURIELA provider, production build),
the schema rebuilt from an empty database and inspected directly (59 tables, 148 validated foreign
keys, zero orphans, 112 check constraints, 194 indexes of which 101 unique, every table with a
primary key), and anonymous probes against the running production build. The full evidence table,
the defects fixed and the remaining external dependencies are in
[RELEASE_READINESS.md](RELEASE_READINESS.md).

## 4h. Organisation-facing security architecture (OLAJI milestone 8)

OLAJI's records are about subjects. Until this milestone every surface was platform-facing, guarded
by a platform permission. The organisation console is the first read surface for a _tenant_, so the
architecture answers one question: how does a tenant read part of a platform investigation without
reading the investigation?

```
/organisations/[slug]/security{,/settings,/export}
        │
        ├─ access.ts            canReadOrganisationSecurity / canManageOrganisationSecurity
        ├─ console.ts           every query carries `organisation_id = <this tenant>`
        ├─ settings.ts          the tenant's own preferences, with its own audit event
        └─ notify.ts            one in-app notification, only if the tenant asked
```

Decisions that later milestones must keep:

- **The tenant predicate is in the SQL, not in the render.** Every read in `console.ts` filters on
  the organisation id in the query. No function takes a finding, case, alert or event id, so there
  is no object reference a caller could tamper with. This is the IDOR defence: the surface cannot
  express "show me row 7".
- **Authorisation is in the module, called by the service.** `access.ts` checks the actor's stored,
  active membership; the pages and the export route call the same services, so a new route cannot
  skip the check.
- **A shared case is a platform case.** `exclusiveCaseFilter` keeps a case visible only while every
  finding on it names this tenant. A case that touches a person, an integration, another tenant or
  no subject is withheld from the tenant entirely — including its reference and deadline — while the
  tenant's own finding remains visible and says it is part of a wider investigation.
- **Preferences narrow what a member sees; they never widen a control.** `member_detail` decides
  summary versus detail for ordinary members only. There is no column for a threshold, a retention
  window, a channel or a detection rule, so an organisation cannot switch off a platform control by
  writing a row.
- **Notifications are in-app, and say so.** The notification names the organisation and links to the
  console; it carries no finding text. There is no email, SMS or push sender in this milestone, and
  no surface claims one.
- **The export is an aggregate, and audited.** Counts by category, level, status and state; no
  subject, case or other tenant. Every cell is escaped, including the tenant-supplied organisation
  name, and the response is `no-store`.

### Route and module map

| Path / module                                 | Responsibility                                        |
| --------------------------------------------- | ----------------------------------------------------- |
| `modules/olaji/organisation/access.ts`        | The two tenant permissions, and the refusals          |
| `modules/olaji/organisation/console.ts`       | Tenant-scoped reads, overview, report, case filter    |
| `modules/olaji/organisation/settings.ts`      | Preferences: schema, defaults, write, audit           |
| `modules/olaji/organisation/notify.ts`        | The single in-app notification path                   |
| `modules/olaji/organisation/csv.ts`           | One escaped CSV cell                                  |
| `modules/notifications/links.ts`              | Resolves a notification's organisation to a live link |
| `app/organisations/[slug]/security/page.tsx`  | The console                                           |
| `app/organisations/[slug]/security/settings/` | Preferences form, or a read-only notice               |
| `app/organisations/[slug]/security/export/`   | The CSV summary route                                 |
