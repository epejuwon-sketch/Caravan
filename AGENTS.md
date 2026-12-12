# AGENTS.md — CARAVAN engineering rules

This file is the persistent memory for anyone (human or AI) working in this repository. Read it
before changing code, and update it when a convention or architectural decision changes.

## 1. Project

CARAVAN is funding and opportunity infrastructure. Nigeria is the launch market; the architecture
must support international expansion without a rewrite. The 15-milestone plan is in
`docs/ROADMAP_15_PROMPTS.md`; the current milestone is stated in the task and in the README status
table.

## 2. Non-negotiable rules

1. Never fabricate funding opportunities, providers, users, revenue, statistics, testimonials or
   integration status.
2. AI-generated opportunity content must never be published without human verification.
3. An opportunity may only be `published` when `verification_status = 'verified'` and
   `last_verified_at` is set. The database enforces this — do not weaken the constraint.
4. Never describe an integration as connected, verified or operational without a real, successful
   validation.
5. Never hardcode credentials, API keys or secrets. Use `.env.local` / the deployment environment.
6. Keep CARAVAN's repository, database and runtime independent from A.E. Exchange only through the
   authenticated API described in `docs/AE_INTEGRATION_CONTRACT.md`.
7. A user must never reach another organisation's records by changing an identifier. Use
   `authorizeOrganisation` with an **active** membership, and filter by owner/organisation in SQL.
8. Do not add speculative tables or modules for features that are not in the current milestone.
9. Do not weaken, skip or delete failing tests to make a build pass. Fix the cause or document the
   limitation honestly.
10. Do not commit `.env*` files, build output, coverage, Playwright artefacts or `node_modules`.

## 3. Commands

```bash
npm run dev            # development server
npm run build          # production build (works without DATABASE_URL)
npm run lint           # ESLint flat config
npm run format         # Prettier write
npm run typecheck      # tsc --noEmit
npm test               # Vitest unit + integration (PGlite, no external DB needed)
npm run test:e2e       # Playwright; add E2E_DATABASE_URL for data-backed specs
npm run db:generate    # generate migration after a schema change
npm run db:migrate     # apply migrations
npm run db:seed        # seed reference data (idempotent)
npm run db:verify      # confirm the live schema has all expected tables
npm run auth:bootstrap-owner -- owner@example.com  # grant platform owner (audited, CLI only)
npm run maintenance:run -- [--dry-run] [--batch 200]  # scheduled upkeep: expiry + purge of stale rows
npm run verify         # format:check + lint + typecheck + test + build
curl /api/health       # unauthenticated liveness/readiness: process + database state only
```

Full verification before finishing a milestone:

```bash
npm run format:check && npm run lint && npm run typecheck && npm test && npm run build
# plus, when a database is available:
npm run db:migrate && npm run db:seed && npm run db:verify
E2E_DATABASE_URL="postgresql://..." npm run test:e2e
```

## 4. Architecture rules

- **Layering:** `app` (routes) → `modules` (domain) → `server/db` + `lib`. Components are
  presentation only: no queries, no authorisation decisions, no business rules.
- **Server-only data access.** Pages are server components and call module services. Never import
  `src/server/db/*` from a client component.
- **One schema source of truth.** Change `src/server/db/schema/*.ts`, then run
  `npm run db:generate` and commit the generated SQL. Never hand-edit `drizzle/meta`.
- **Validation at every boundary.** Zod schemas in the owning module. URL params are parsed by
  `src/modules/discovery/search-params.ts`.
- **Errors are typed outcomes.** Database failures map to `unconfigured` / `unavailable` /
  `not_found`; never render an empty list when the real state is "no database".
- **Money:** `numeric(18,2)` in SQL, strings in TypeScript, formatted only through
  `src/lib/money.ts`. Always carry an explicit currency; never assume NGN. A record has either a
  range (`amount_min`/`amount_max`) or a fixed amount (`amount_fixed`), never both.
- **Dates:** `timestamptz` everywhere; format with UTC in `src/lib/money.ts` for stable rendering.
  Provider deadlines are entered as wall-clock time plus an IANA zone and converted with
  `src/lib/datetime.ts`; never interpret a deadline in the server's own timezone.
- **Lifecycle is data.** `src/modules/opportunities/lifecycle.ts` owns the transition table,
  editable states and critical-field list. Services and pages ask it; they never re-implement the
  rules. Adding a status means adding transitions and tests, not an `if` in a page.
- **Blockers are computed.** `publishBlockers()` in `src/modules/opportunities/validation.ts` is the
  single source of publication preconditions. Approval refuses while it returns anything.
- **Two histories.** Every staff mutation writes `opportunity_revisions` (domain history) and
  `audit_events` (security trail) in the same call. Do not add one without the other.

### Commercial rules (pricing, allowances, usage)

- `src/modules/billing/plans.ts` is the single source of plan prices, descriptions, entitlements and
  `limits`. A price or allowance change is an edit there **plus** the matching row update in
  `drizzle/*_pricing_entitlements.sql`, **plus** an update to `tests/unit/pricing.test.ts`. The
  database, the docs and the tests must never disagree.
- Prices are integers in the currency's minor unit and are formatted only through
  `formatMinorUnits()`. Never hardcode a formatted price in a component or a test fixture.
- Allowances are enforced in the module that owns the records, inside the write transaction, under
  `withUsageLock`. Never enforce a limit in a page, a component or an action wrapper.
- Stocks are counted live (`countLiveUsage`); flows are counters in `usage_counters`. Do not add a
  counter for something you can count, and do not add a live count for something that leaves no row.
- A limit refusal is a typed outcome (`limit_reached` with `used`, `limit`, `upgradeTo`), never an
  exception and never a silent truncation.
- Public pricing must stay honest: no invented metric, no fake "most popular" claim that is not a
  product decision, no CTA that implies checkout works when payments are disabled.
- A plan may not sell what nobody has built. Any entitlement marked `operational: false` in
  `CAPABILITY_COVERAGE` is labelled in both catalogues — "(planned)" on `/billing/plans`, "Planned,
  not yet available" on `/pricing` — through `plannedCapabilityLabels()`. When a capability ships,
  flip `operational` to `true` and the labels disappear by themselves. Never delete the marker to
  make a page look complete.
- Anything a public form writes (`sales_enquiries`) is validated, rate limited and audited, and
  creates no subscription, invoice or charge. Storing it and telling staff are separate steps: the
  notification reports the rows it wrote, and `sales.enquiry_notifications_retried` closes the gap
  if the second step was lost.

## 5. Security rules

- Every mutating operation needs a permission check (`authorizePlatform` or
  `authorizeOrganisation`) before any read or write.
- Parameterise SQL. Escape `LIKE` patterns (`escapeLikePattern`). Never interpolate user input into
  `sql.raw`.
- Audit sensitive actions through `recordAuditEvent`; never log secrets, tokens, document contents
  or full personal records.
- Keep provider credentials server-side. Nothing sensitive may reach a client component or a
  response body.
- Never trust a client-supplied address or URL. Derive the client IP through
  `clientAddressHash()` (trusted proxy hops only) and allowlist any URL before passing it to
  `redirect()`.
- New mutating server actions must call `guardCsrf`; `tests/unit/action-csrf-coverage.test.ts`
  fails the suite otherwise.
- Anything that expires by the clock must also be purged by `runMaintenance`. Add the step there
  rather than a bespoke cron script, and keep it bounded by `--batch`.
- New routes that accept input must validate it and must return honest error states.

## 6. Testing rules

- Unit tests: `tests/unit/*.test.ts`. Pure logic, no database.
- Integration tests: `tests/integration/*.test.ts`, using PGlite with the real migrations. Add a
  test whenever a constraint or ownership rule changes.
- Browser tests: `tests/e2e/*.spec.ts` against the production build. Environment-specific
  assertions must be skipped explicitly based on `E2E_DATABASE_URL`.
- Do not mock the database in integration tests. Do not mock modules in unit tests when the real
  function is cheap to call.
- Data-backed e2e specs run `test.describe.configure({ mode: 'serial' })` because fixtures are
  shared; keep fixture names prefixed with `e2e-fixture-` and clean them up in `afterAll`.
- Catalogue tests must cover the negative case as well as the positive one: an unpublished,
  unverified or deleted record must not appear in results, facets, search or a detail read.

## 6a. Opportunity content rules

- Only staff with the right capability may create, edit, verify, approve, moderate or manage
  taxonomy. There is no provider self-service yet.
- Record only what the provider published. Blank is correct for unknown values; never infer an
  amount, deadline or eligibility rule.
- A published record must have a source, a summary of at least 20 characters, at least one applicant
  type or eligibility requirement, and a deadline that has not passed.
- Editing a critical field on a published record returns it to `in_review` and marks verification
  `stale` in the same transaction. Do not "helpfully" keep it published.
- `ai_summary` is generated text. It never satisfies verification, never becomes the public
  description, and must be labelled as generated wherever it is shown.
- Eligibility `structured` keys are a closed vocabulary (see `structuredValueSchema`). Adding a key
  means adding it there and to the matching engine's tests.

## 7. Known pitfalls

- **404 status and Suspense:** `app/opportunities/loading.tsx` must stay inside the
  `(catalogue)` route group. A `loading.tsx` in a parent segment wraps child routes in a Suspense
  boundary, the response streams with status 200, and `notFound()` can no longer set 404.
- **Drizzle error messages:** driver errors are wrapped as `Failed query: ...`; the PostgreSQL
  constraint name lives on `error.cause`. Use the `errorText`/`expectConstraintFailure` helpers in
  `tests/integration/schema.test.ts`.
- **Enum additions and migrations:** `drizzle-kit` emits `ALTER TYPE … ADD VALUE` statements. They
  are safe inside the migration transaction as long as no statement _uses_ the new value, so keep
  comparisons as `::text` in check constraints. Renaming a generated migration also requires editing
  the `tag` in `drizzle/meta/_journal.json`.
- **Audit entity ids are UUIDs.** A non-UUID identifier (such as a funding-type code) belongs in the
  audit `metadata`, not in `entity_id`.
- **Playwright label collisions:** `getByLabel` matches substrings, so "Currency" also matches
  "Programme budget currency". Use `{ exact: true }` where labels overlap, and assert status text
  with `getByText` because several `role="status"` banners can be on a page at once.
- **Environment typing:** use `Record<string, string | undefined>` for injectable env objects;
  `NodeJS.ProcessEnv` requires `NODE_ENV` and breaks simple test objects.
- **Two database drivers:** runtime uses `node-postgres`; tests use PGlite. Domain code depends on
  `AppDatabase` (`src/server/db/types.ts`), not on a driver-specific type.
- **Build without a database:** every DB-reading page must be `dynamic = 'force-dynamic'` and must
  handle `DatabaseNotConfiguredError`. The production build must never require a database.
- **Next.js rewrites `tsconfig.json`** on build (JSX runtime, `.next/dev/types`). Keep those
  changes.
- **Search predicates must stay indexable.** Never add an `ilike` on an `opportunities` column to
  the catalogue's search `OR`: it turns every search into a sequential scan (measured: the GIN index
  is abandoned as soon as one unindexable branch joins the OR). Match reference data by resolving
  ids first and passing them to `inArray`, which the planner combines as a bitmap OR.
- **Aggregate dates and the two drivers.** A hand-written `sql<Date>` aggregate is a type
  assertion, not a decoder: PGlite (integration tests) returns a `Date`, node-postgres (runtime)
  returns text, so a page that calls `.toISOString()` on it throws in production while every test
  passes. Use drizzle's `min`/`max` helpers and normalise through `toDate` in
  `src/modules/olaji/operations.ts` before formatting. The OLAJI e2e spec caught exactly this.
- **Drizzle arrays in `sql` templates.** `${jsArray}` expands to a parameter list `($1, $2)`, which
  cannot be cast to an array type. Use `sql.join` to build an explicit `ARRAY[...]` literal
  (`enumArrayLiteral`) or `inArray`.
- **`getByLabel` in Playwright matches substrings** — "Search" also matches the "Research funding"
  checkbox. Use `{ exact: true }` or `getByRole('group', { name: … })` for fieldset legends.
- **E2E specs share one database.** Scope assertions to your own fixtures (unique slug prefix plus
  a `q=` term); never assert "no results" for a filter another spec could satisfy.
- **Scope E2E cleanup, too.** Specs run in parallel files against one database, so a
  `delete … where slug like 'e2e-%'` or `email like '%@e2e.test'` wipes another spec's fixture
  mid-run. Delete by your own run id (`%${runId}${EMAIL_DOMAIN}`) or your own provider prefix, and
  give each spec its own provider slug.
- **The provider stub parses the request body.** `tests/e2e/support/stub-gemini.mjs` must
  `JSON.parse` the request and read `contents[].parts[].text`; regexing the raw JSON body fails
  because newlines are escaped.
- **Ambiguous `getByText` in the AURIELA thread.** The question appears in the sidebar, the `h1`
  and the thread. Scope to `getByRole('list', { name: 'Conversation' })`.
- **Data-backed E2E needs a migrated, seeded database.** Run `npm run db:migrate` then
  `npm run db:seed` (countries are a foreign key for providers) and export `E2E_DATABASE_URL`.
  Without it the suites skip, which is the honest state — do not "fix" a skip by faking data.
- **Never let a test read the wall clock where the code under test reads one.** Alert routing
  defers non-urgent deliveries during Lagos quiet hours (22:00–06:00), so a suite that called
  `new Date()` passed all afternoon and failed all night. Pass one explicit instant
  (`tests/integration/olaji-delivery.test.ts` uses `at()` around `NOON_UTC`) to `raise`,
  `deliverAlert`, `sendDueDeliveries` and `recoverStaleClaims`. If a test must sit inside the
  quiet window, say so in a comment and assert the deferral, not the send.
- **A foreign key to a row another spec deletes will break a parallel run, not a serial one.**
  `security_events` references `users`, and specs delete their fixture users; the queue read the
  audit row first and inserted second, so the reference was valid when read and gone when written.
  Resolve nullable references inside the insert (`existingReference` in
  `src/modules/olaji/events.ts`) so a deleted account stores `null` — the state `on delete set
null` already produces — instead of aborting a whole queue pass. Never widen a timeout for this.
- **A queue action must not fail because one row is unrepresentable.** Isolate per row (see
  `runRiskEvaluation`) and report the rejection in the report, so the operator sees a number, not
  an error page.
- **Durable work needs a sweep, not a promise.** The sales enquiry is stored before staff are
  notified; if the process dies in between, `sales.enquiry_notifications_retried` in
  `runMaintenance` re-attempts it from the enquiry row. Any new "store then notify" path needs the
  same shape: idempotent insert, a grace period, and a bounded lookback so ancient rows cannot
  starve the scan.

## 8. Style

- TypeScript strict, no `any` (use `unknown` and narrow). `noUncheckedIndexedAccess` is on, so index
  access is optional — handle it.
- Prefer small pure functions and explicit return types on exported functions.
- Comments explain _why_, never restate the code or narrate the diff.
- Tailwind: use design tokens (`bg-ink-900`, `text-gold-300`, `border-line`); no arbitrary hex
  values in components. Black-and-gold, flat surfaces, no decorative gradients, no fake metrics.
- Accessibility: semantic landmarks, labelled form controls, visible focus, skip link, sufficient
  contrast, no keyboard traps.
- User-facing copy: plain language, no unexplained jargon, state real availability.

## 9. Definition of done for a milestone

1. Repository inspected; starting commit recorded.
2. Requirements and boundaries documented in `docs/`.
3. Code implemented within existing modules; no duplicate infrastructure.
4. New behaviour covered by unit, integration and/or browser tests.
5. `npm run verify` passes; database migration and schema verification pass when a database exists.
6. Documentation and this file updated.
7. Final report states what is implemented, what is not, and what is blocked on external services.

## 10. Current milestone state

- Milestone 1 complete: foundation, domain model, permission model, public shell, tests, docs.
- Milestone 2 complete: authentication, sessions, email verification, password reset, organisations,
  memberships, invitations, role enforcement, rate limiting, CSRF, audit logging, account UI.
- Milestone 3 complete: funding intelligence model (17 funding types with managed definitions,
  funding model/certainty, fixed or range awards, equity/interest/repayment terms, programme budgets,
  award counts, duration, IANA deadline zones), structured eligibility rules, lifecycle state
  machine with computed publication blockers, `opportunity_revisions`, verification records,
  revalidation on critical edits, withdrawal with reason, expiry sweep, staff queue/record/taxonomy
  UI and new create/update/verify/approve/moderate/taxonomy capabilities.
- Milestone 4 complete: public discovery. Generated weighted `tsvector` with a GIN index, 13
  filters, 6 sort orders, relevance ranking, pagination with real totals, shareable canonical URLs,
  `noindex` on filtered views, an honest "not stated in this record" panel on detail pages, and
  partial/expression indexes for the public sort orders.
- Milestone 5 complete: ingestion and source verification. `opportunity_sources` (provenance,
  verification state, HTTP validators), `source_retrievals` (one row per attempt),
  `ingestion_jobs`, `ingestion_candidates` (review queue). Staff pages `/admin/sources` and
  `/admin/ingestion`; scheduled retrieval through `npm run ingest:run -- <operator-email>`.
- Milestone 5 conventions future work must keep:
  - Ingestion never publishes. A candidate becomes a draft through `promoteCandidate`; it then needs
    eligibility, verification and approval like any manually entered record. Do not add an
    auto-publish path.
  - All extraction goes through `extractRecords(method, body, baseUrl)`. Add a method to that
    dispatch instead of calling an extractor directly from a job. Extraction copies stated values and
    records gaps in `missingFields`; never infer an amount, currency or deadline.
  - Every outbound fetch goes through `src/modules/ingestion/retrieval.ts` with a transport and
    `LookupFn` injected. Tests must inject both; no test may reach the public internet. Do not
    bypass `url-safety.ts` to reach a private host — if a local fixture is ever needed, make the
    policy explicit rather than adding a silent bypass.
  - Source verification and the official flag are coupled: only `verifySource` can set
    `isOfficial`, and changing a source's URL clears both (`stale`). Do not let a plain edit restore
    them.
  - Reviewer decisions are append-only: candidates are never deleted, and a merge writes a revision
    on the target opportunity rather than editing its provenance.
  - `candidateStage` / `PIPELINE_STAGE_LABELS` in `src/modules/ingestion/pipeline.ts` are the only
    staff vocabulary for pipeline position. Do not invent a second status vocabulary in UI code.
- Milestone 4 conventions future work must keep:
  - The catalogue vocabulary lives in `src/modules/discovery/search-params.ts`. Add a filter there
    (parse, serialise, label) before touching the repository or the UI; pages never read raw
    `searchParams`.
  - `parseCatalogueSearchParams` returns `{ values, rejected }`. New filters must reject invalid
    values instead of coercing them, and the page must keep reporting `rejected` to the user.
  - Public reads go through `searchPublishedOpportunities` / `findPublishedOpportunityBySlug` so the
    `publishedConditions` visibility rule stays in one place. Do not write a new public query.
  - "Unknown" is never zero: a missing amount, deadline or provider must not match an amount or
    date filter, must sort last, and must be named in the detail page's "not stated" panel.
  - Amount filters require a currency. Do not add cross-currency comparison; there is no FX layer.
- Milestone 3 conventions future work must keep:
  - Extend `src/modules/opportunities/*` and `src/modules/taxonomy/*`; do not create a parallel
    opportunity store or a second taxonomy.
  - Reuse `publishBlockers()`, `availableActions()` and `canTransition()` instead of writing new
    permission or transition logic in pages or actions.
  - Any new opportunity column that changes what applicants rely on belongs in `CRITICAL_FIELDS`,
    so editing it reopens review.
  - Publication without a source stays blocked; the source registry arrived in milestone 5.
- Milestone 2 conventions future work must keep:
  - Every mutation is a server action in `src/app/actions/*` that calls `guardCsrf(formData)` first,
    then a service in `src/modules/*`. No business logic in components.
  - Services take `db` as their first argument and return discriminated results
    (`{ ok: true, ... } | { ok: false, code, message, fieldErrors? }`); authorisation failures throw
    `AuthorisationError`. Never trust an `organisationId` or `userId` from the client: services
    re-authorise the actor against the database-loaded memberships.
  - Sessions are opaque tokens; only the SHA-256 hash is stored. `resolveSession` is the only way to
    turn a cookie into a user, and it re-checks the account status on every call.
  - Platform owner is granted only by `npm run auth:bootstrap-owner`; no web flow can create or
    grant it.
  - Email has no provider yet. `dev_email_outbox` stores messages for tests and development and is
    refused unless `ALLOW_EMAIL_OUTBOX=true`. Never report an email as sent when
    `delivery.delivered` is false.
- Milestone 6 complete: AURIELA funding intelligence. Grounded answers over published, verified,
  non-expired records only; `AurielaAnswer` labels generated prose, verified facts, source notes,
  suggestions and unknowns separately; conversations and messages persisted per user and audited;
  a single `gemini` adapter with timeout, bounded retries and honest unavailability. See
  `docs/AURIELA.md`.
- Milestone 6 conventions future work must keep:
  - Retrieval starts from `publicVisibilityConditions` in `src/modules/opportunities/repository.ts`.
    Do not write a second "public" predicate for AURIELA (or anything else); a draft, unverified,
    deleted or expired record must be impossible to cite.
  - `validateAnswer(answer, records)` runs after every provider call, including the stub in tests.
    A fact or citation the records do not support is dropped, never rendered. Do not add a provider
    path that skips validation.
  - Provider credentials live only in the server environment (`AURIELA_*`). No route, server action
    or component may read or forward them, and no second provider is added as a silent fallback: an
    unsupported `AURIELA_PROVIDER` is reported as unsupported.
  - Unavailability is a state, not an error to hide: `getAurielaAvailability()` drives both the
    `/auriela` pages and the landing page copy. Never render a canned or demo answer.
  - AURIELA costs money per call, so every turn passes `RATE_LIMITS.aurielaMessage` before the
    provider is touched. Do not move the rate limit after retrieval.
  - Conversations are private to their owner (`canAccess`); an organisation thread additionally
    requires an active membership, re-checked from the database on every read.
- Milestone 7 complete: eligibility matching and personalised recommendations. Applicant profiles
  for people and organisations, a pure rule engine (`src/modules/eligibility/evaluate.ts`), ranked
  matches, requirement-by-requirement explanations, saved matches and AURIELA explanations grounded
  in the stored evaluation. See `docs/ELIGIBILITY.md`.
- Milestone 7 conventions future work must keep:
  - `evaluateOpportunity` stays pure: plain data in, plain data out. It never reads the database,
    never throws and never writes. Persisting a verdict is a service decision (`saveMatch`,
    `explainMatch`), never a side effect of rendering a page.
  - A field the applicant has not provided is `unknown`, never `not_met` and never a zero score.
    `needs_review` is for comparisons CARAVAN cannot make safely (free text, another currency, an
    unrankable qualification). Do not "improve" a verdict by guessing.
  - Derived rules (applicant type, country) only fill silence: they apply when no explicit
    requirement of that kind exists, and an empty array means "not stated", not "anyone".
  - Every recommendation starts from `publicVisibilityConditions`. Do not write a second
    "published and verified" predicate; drafts, unverified, deleted and expired records must be
    impossible to recommend, save or explain.
  - No FX layer exists. A revenue requirement in another currency is `needs_review`; do not compare
    amounts across currencies.
  - Profile reads and writes are scoped to the session: personal profiles to their owner,
    organisation profiles to active members (write requires `org.update`). Never trust an
    organisation id from the client.
  - Audit events for profiles and matches carry field names, verdicts and outcomes only — never the
    values the applicant entered.
  - AURIELA explains the stored evaluation; it never decides eligibility. Keep the `EVALUATION`
    block authoritative and keep `sanitizeUntrustedText` stripping frame markers.
- Milestone 8 complete: application workspace. Applications, checklists built from the record's own
  requirements, deadline tracking, private document uploads and an application-scoped AURIELA
  assistant. See `docs/WORKSPACE.md`.
- Milestone 8 conventions future work must keep:
  - CARAVAN never submits an application and never says one was submitted. Recording a submission
    requires the applicant's own date and provider reference; `planStatusChange` refuses otherwise
    and the interface states "CARAVAN did not submit this application".
  - `allowedNextStatuses` offers every structurally reachable status, including `submitted`, because
    the form is where the applicant supplies the evidence. Enforcing the evidence rule belongs in
    `planStatusChange`, not in the list the UI renders.
  - A checklist item records where it came from (`opportunity_requirement`, `applicant_task`,
    `caravan_suggestion`) and is fingerprinted from the requirement text. Never silently reword or
    delete an applicant's item: drift is reported next to it.
  - Exclusions are rules about who must not apply, not tasks. `buildChecklistDrafts` skips them.
  - Uploads are validated by content signature, not by the browser's declared type, and stored
    outside `public/` under a generated key. `getStorageRoot` refuses a servable directory. Files
    are not malware-scanned: say so in the interface rather than implying otherwise.
  - Every application read goes through `findAccessibleApplication`, which re-reads membership from
    the database. A changed identifier must resolve to nothing, not to someone else's record.
  - Migration DDL must not reference an enum value added in the same migration file: the migrator
    runs pending migrations in one transaction, so `ALTER TYPE ... ADD VALUE` cannot be used by an
    index or check created alongside it. Use a column predicate (`archived_at is null`) or a
    `::text` comparison in checks.
- Milestone 9 complete: organisation dashboards, reviewer workflow, notifications and read-only
  platform oversight. See `docs/REVIEWS.md`.
- Milestone 9 conventions future work must keep:
  - A review is internal. `completeReview` records a recommendation and never writes
    `applications.status`, never contacts the provider and never reports a funding probability.
    Every score panel carries "Internal preparation score, not a probability of funding".
  - `allowedReviewStates` in `src/modules/reviews/state.ts` owns the state machine; the service, the
    UI and the tests all read it. Do not add a second transition table.
  - Completion requires an assessment for every active required criterion. Enforce that in
    `completeReview`, not only in the form.
  - Comment visibility is filtered in `loadReviewDetail` before the data reaches a component
    (`canViewComment`). Never ship an internal note to a component and hide it with CSS.
  - `canReadInternal` = `org.applications.read` or "this actor is the assigned reviewer". A reviewer
    still cannot manage applications or complete reviews.
  - Oversight (`platform.organisations.read`) is read-only and excludes applicant documents,
    personal records and private notes. Opening an organisation writes an audit event.
  - Notifications are in-app rows only; there is no email/push sender yet. Do not claim one.
  - Repeated form controls need unique DOM ids (`id` prop on `Field`, `TextareaField`,
    `SelectField`); several criteria render the same field names on one page.
- Milestone 10 complete: funding-provider, institutional and partner portals. See
  `docs/PROVIDERS.md`.
- Milestone 10 conventions future work must keep:
  - A provider is an ordinary organisation with an attached `provider_accounts` row. There is no
    separate provider identity: membership, invitations and roles stay in the organisation model.
  - `getProviderContext` is the single entry point. It requires an active membership, a provider
    account for that organisation, and the requested permission. Never query provider tables
    directly from a page.
  - Verification is claimed by the provider and decided by platform staff. `decide()` refuses a
    decision when the deciding actor is an active member of the claiming organisation; keep that
    check, and keep the event history instead of overwriting it.
  - A provider can only see applications to programmes it owns (`ownerOrganisationId`). A partner
    grant is the only path to another organisation's application and it is read-only.
  - `partner_access_grants` may be created by the applicant's organisation (`org.applications.manage`)
    or by the programme's owner (`provider.decisions.record`). An opportunity grant is owned by the
    programme's provider only.
  - Internal provider notes are filtered in `loadProviderApplication` and never reach
    `loadApplicantProviderActivity`; an unreleased decision is likewise invisible to the applicant.
  - Provider drafts are created as `publicationStatus: 'draft'` with the provider's own
    `ownerOrganisationId`, its `providerId` and its first active source. Publication still runs
    through platform verification — the portal never publishes.
  - The claim page is the only provider page that opens without an account
    (`loadProviderClaimPage` in `provider/claim.ts`). Every other page keeps `loadProviderPage`;
    do not relax it, or a provider slug becomes a way to enumerate organisations.
  - Provider-facing blockers exclude the checks only staff can clear
    (`isStaffOnlyBlocker`: source verification, last-verified date, revalidation). Everything else
    is the provider's to fix, and submitting with those still moves the record to `in_review` so
    staff review is never blocked by provider inaction.
  - Every active partner grant renders `RevokeGrantForm` next to it on the programme and
    application pages; a grant with no revoke control is an access leak with no way back.
  - The provider AURIELA view (`buildProviderAssistantContext`) excludes internal notes unless the
    viewer may review, and its drafts are returned as `draft` for the human to copy, never applied.
  - There is no email, payout, award-confirmation or payment integration. Do not claim one.
- Milestone 11 complete: subscriptions, entitlements, invoices, payment attempts, webhooks and the
  billing surfaces. See `docs/BILLING.md`.
- Milestone 11 conventions future work must keep:
  - `getEffectiveEntitlements` is the only way to decide what a plan grants. Never branch on a plan
    code in a page or action, and never read entitlements from a request value.
  - Money is an integer in the currency's minor unit. Format through `formatMinorUnits`; never use
    floats, and never assume two decimal places.
  - Every subscription has exactly one scope (`user` or `organisation`) and the database enforces
    the matching owner id. Organisation entitlements and personal entitlements never mix.
  - A subscription changes state only through `subscriptions.ts` and `lifecycle.ts`. The service
    authorises first, writes the audit event with the same transaction handle, and returns a typed
    failure (`forbidden`, `invalid_state`, `payment_required`, `payments_unavailable`) that the UI
    shows verbatim.
  - A payment applies only after `provider.verify()`. A webhook is stored, deduplicated on
    `(provider, event id)` and then reconciled; never trust a payload or a redirect to activate a
    plan. `applyVerifiedTransaction` refuses a second application of the same attempt.
  - `payments/contract.ts` is the whole provider surface. A new provider is an adapter, never a
    branch inside the service layer, and never a silent fallback when configuration is wrong.
  - Live charging is refused by code (`LIVE_MODE_SUPPORTED` in `payments/config.ts`). Keep it
    that way until a milestone explicitly activates live payments with evidence.
  - Billing pages resolve an organisation from its slug and re-authorise from the database; a slug
    or id from a form is a lookup key, never proof of access. Missing and forbidden both render 404
    for invoices and subscriptions.
  - Billing reads go through `access.ts`/`overview.ts`; pages never query billing tables directly,
    which is what keeps the scope filter impossible to forget.
  - The interface must state the real payment state (not configured / sandbox / live). Never show a
    connected provider, a successful charge or an active plan that the database does not support.
- Milestone 12 complete: analytics and reporting across the catalogue, applicants, organisations,
  providers and the platform, plus CSV exports and data-quality rules. See `docs/ANALYTICS.md`.
- Milestone 12 conventions future work must keep:
  - Every metric is a query over live rows inside the viewer's permission. No cached dashboards, no
    demo numbers, no pre-computed aggregate table that could drift from the records.
  - The public report reuses `publicVisibilityConditions` from the catalogue module. Never write a
    second definition of "visible to the public"; a metric that counts a draft is a bug.
  - Scope lives in the query, never in the page: the applicant report filters on `actor.userId` and
    `organisation_id is null`; the organisation and provider loaders return `null` for a non-member
    or unclaimed account so a changed identifier is a 404.
  - Ranges are local-day, half-open UTC windows built by `parseAnalyticsRange`. Invalid input falls
    back to the default and the page prints the reason; it never silently widens a report.
  - Aggregate breakdowns of other people's data go through `suppressSmallCohorts`. A new breakdown
    is either suppressed or explicitly justified as an individual view.
  - Amounts are never summed across records or currencies. Money appears only as per-currency
    verified totals in the platform console, behind `platform.billing.manage`.
  - An export reuses the screen's permission check, neutralises formula prefixes, refuses more than
    `MAX_EXPORT_ROWS`, and writes an `analytics.export` audit event.
  - A rule the database already enforces as a constraint does not belong in data-quality findings.
  - When a query repeats a parameterised expression in both `select` and `groupBy`, group by the
    ordinal (``sql`1` ``); repeating it binds the parameters twice and Postgres rejects the query.
- Milestone 13 complete: the machine/API integration layer. Integration principals with an owning
  user, hashed bearer tokens, capability allowlist, human approval queue for every write, kill
  switch, replay guard and integration audit trail. See `docs/AE_INTEGRATION_CONTRACT.md` and the
  operator runbook `docs/AE_INTEGRATION.md`. Verified with 835 Vitest tests, 67 Playwright tests
  (including `tests/e2e/integrations.spec.ts`), a migration applied to a fresh database, and a
  production build. A.E. itself is still not connected.
- Milestone 13 conventions future work must keep:
  - A machine identity is a row in `integration_clients`, never a session. It carries no role and it
    applies nothing itself. A write executes as the **approving human**, through the ordinary
    service. `resolveOwnerActor` must still succeed at approval time, so suspending or removing the
    owner stops the integration without touching its record.
  - One envelope for every refusal. Handlers may return `{ status, body }`, but `runIntegrationRoute`
    passes anything at or above 400 through `errorEnvelope`, so a caller always parses
    `{ error: { code, message, requestId, details? } }`. Do not special-case a handler's shape.
  - The kill switch is a singleton row seeded by migration `0014`. `setKillSwitch` upserts, so
    engaging it always works even on a database that predates the seed; a raw `update` on a missing
    row would silently do nothing, which is why the seed exists.
  - `platform.integrations.manage` stays owner-only. Do not widen it to `admin`.
  - The capability registry in `src/modules/integration/capabilities.ts` is the allowlist. A route
    that is not registered there cannot be reached. Every non-GET capability must declare
    `requiresApproval: true`; a write that applies directly is a design failure, not a shortcut.
  - Writes never execute on request. They are stored as `integration_proposed_actions` with a
    canonical payload hash; approval re-hashes and refuses on mismatch (`tampered`), refuses replay,
    refuses expiry, and refuses a target that is no longer a draft.
  - An agent's free text is data. `validateAgentProposal` rejects authority-bearing fields and
    `scanUntrustedText` flags instruction-shaped text for the reviewer. Never feed proposal text
    into a prompt, a shell or a query.
  - Tokens are stored as SHA-256 hashes only, looked up by prefix and compared in constant time.
    Never log, return or audit a token value or a hash of a presented secret.
  - Organisation scope is a ceiling, not a hint: a principal bound to one organisation gets 404 for
    any other, even when its owner is a member of that other organisation.
  - Suspension and revocation revoke live tokens immediately; a resumed principal needs a new token.
  - Status must stay honest: `not_configured` → `configured_unverified` → `verified`, where
    `verified` requires a recorded successful request. Never render "connected" from a stored
    credential.
  - **A.E. is not connected.** Do not add a token for it, a fake dashboard or a "connected" badge.
    The remaining A.E. work is on A.E.'s side, consuming this API.
- Milestone 14 complete: hardening audit. Trusted-hop client IP extraction, CSRF coverage enforced
  by a static test, Paystack checkout URL allowlist, nonce-based CSP (`src/modules/security/csp.ts`,
  `src/proxy.ts`), route-level integration API tests, batched integration counts (N+1 removed), and
  the scheduled upkeep job (`src/modules/operations/maintenance.ts`, `npm run maintenance:run`).
- Milestone 15 complete: release audit. Every gate re-run from a clean tree, schema rebuilt from
  empty and inspected directly (59 tables, 148 validated foreign keys, zero orphans, 112 check
  constraints, 101 unique indexes), anonymous probes against a production build, and a live preview
  walked as a visitor and as a real account. Evidence and the release decision live in
  `docs/RELEASE_READINESS.md`; keep that document current rather than adding a second status page.
- Milestone 15 conventions future work must keep:
  - `src/lib/app-url.ts` is the only place an absolute link origin is chosen. Do not read
    `NEXT_PUBLIC_APP_URL` in a page, action or service; `tests/unit/app-url.test.ts` fails if a
    second variable name appears.
  - `/api/health` stays quiet: process and database state only, no host, build id or credential, and
    503 when a configured database does not answer. It is public by design; do not add detail to it
    that would help reconnaissance.
  - User-facing limits and entitlements go through `limitLabel` / `formatLimit` /
    `entitlementLabel` in `src/modules/billing/labels.ts`. Raw plan keys are camelCase and a
    `replace(/_/g, ' ')` will not humanise them.
  - `TRUSTED_PROXY_HOPS` must match the real proxy chain. Setting it too low lets a caller choose
    its own rate-limit identity through `X-Forwarded-For`.
- OLAJI milestone 1 complete (of 8): security intelligence foundation. Eleven-category event
  vocabulary with per-category retention, `security_events` + `security_event_processing`,
  `security_policies`, `risk_findings` + `risk_finding_evidence`, `security_cases`; an audit-trail
  adapter (`AUDIT_EVENT_MAP`, ~50 actions) instead of duplicate emitters; a deterministic policy
  engine with five bounded outcomes; two threshold rules; review and case creation; the
  `/admin/security` console; a `security.events_purged` maintenance step. See `docs/OLAJI.md`.
- OLAJI conventions future work must keep:
  - **One record per action.** Security events are translated from `audit_events` by
    `AUDIT_EVENT_MAP`; do not add a second emitter at a call site for an action the audit trail
    already records. Add the line to the map and the type to `catalogue.ts` together — a unit test
    refuses a mapping the catalogue does not admit.
  - **The vocabulary is closed.** `src/modules/olaji/catalogue.ts` owns categories, admitted types
    and retention days. Intake rejects anything else. A new category needs a label, a retention
    rule, a type list and tests, not a free-text `type` string.
  - **Evaluation never becomes non-deterministic.** Findings are keyed on rule + subject + window;
    a repeated pass must insert nothing. Do not introduce a model, a random score, a decay curve or
    a time-of-day weight into `risk.ts`. If a probabilistic signal is ever wanted, it belongs in a
    policy whose `confidence` states it, with the evidence recorded.
  - **OLAJI never restricts anyone.** No code path may suspend, ban, delete or notify a subject.
    `restrict_operation` requires a policy grant, named evidence and prior human review, and no
    shipped policy grants it (`tests/unit/olaji-policy.test.ts` asserts that). Account state
    changes stay in the identity module.
  - **A finding is not a verdict.** `explanation` is required, human-readable, and must name the
    observation and say it is not proof. Severity and confidence stay separate columns; never
    collapse them into one "risk score".
  - **Reported evidence cannot escalate.** Trust is `authoritative` (CARAVAN's own trail),
    `derived` (OLAJI's conclusion) or `reported` (anything else). Reported-only evidence caps the
    outcome at `monitor`.
  - **Evidence is a pointer.** `risk_finding_evidence` joins to `security_events`; never copy event
    payloads into the finding. A retention purge removes the link and leaves the explanation.
  - **Authorisation is inside the module.** `assertSecurityRead` / `assertSecurityManage` in
    `src/modules/olaji/access.ts` are called by the services, not only by pages and actions.
    `platform.security.*` is owner/admin only; do not widen it to reviewer or member.
  - **Every number on `/admin/security` is a live query.** No cached counters, no sample data, no
    "security score". Empty states must say what an empty result means.
  - **No AI in the security path.** OLAJI does not call AURIELA or any provider. An assistant may
    summarise findings later, but it must never produce the decision, and its text must be labelled
    as generated.
  - Untrusted metadata is data: it is redacted, size-bounded and stored. Never feed an event's
    metadata into a prompt, a shell or a query.
- OLAJI milestone 2 complete (of 8): the investigation workflow. `security_case_activity` is the
  append-only timeline; `case-workflow.ts` owns every move (transition, assignment, severity, note,
  finding attach/detach); `/admin/security/cases` is a filterable queue and
  `/admin/security/cases/[id]` is the working surface. Conventions future work must keep:
  - **One writer for case state.** `src/modules/olaji/case-workflow.ts` is the only place that sets
    `status`, `severity`, `assigned_to_user_id`, `assigned_at`, `closed_at` or `resolution`.
    `CASE_TRANSITIONS` is the state machine: add a move there or not at all. Do not write those
    columns from a page, an action or a future API route.
  - **Change and record commit together.** Every mutation appends one `security_case_activity` row
    and one `security.case.*` audit event in the same transaction (`appendActivity`). A state change
    with no timeline entry is the gap an investigation cannot afford.
  - **A closing status needs a resolution.** `resolved`/`closed` require 10–4000 characters, stored
    as `resolution`; reopening clears `resolution` and `closed_at` but leaves the earlier decision
    on the timeline. The database checks `closed_at` and `assigned_at` consistency, so do not set
    one without the other.
  - **An assignee must already be able to read the case.** `assignCase` refuses an inactive user or
    one without `platform.security.read`. Never assign work as a way to grant access.
  - **Notes are timeline-only.** `addCaseNote` writes the text to `security_case_activity`; the
    audit event records that a note exists and its length, never its content. Never render a note
    to a subject, an organisation or a public page.
  - **Severity can be corrected, not erased.** `updateCaseSeverity` needs a written reason and
    records the previous and new level; attaching a finding may raise a case and never lower it.
  - **Investigation is not enforcement.** No case action restricts, suspends, deletes or notifies.
    Acting on a conclusion stays in the identity module with its own guard and audit.
  - **One id per field on a page.** Several case forms share the field name `note`, so each
    `TextareaField` gets an explicit `id` (`review-note`, `transition-note`, `assignment-note`,
    `severity-note`). Duplicate ids break label association for screen readers and for `getByLabel`
    in tests. Do the same for any new form that shares a field name with another form on the page.

- OLAJI milestone 3 complete (of 8): operational alerting, escalation and response coordination.
  `security_alerts` + `security_alert_activity` (migration `0017_security_operations`);
  `src/modules/olaji/alert-routing.ts` holds the versioned routing and escalation policy;
  `src/modules/olaji/alert-workflow.ts` owns every state change; `/admin/security/alerts` and
  `/admin/security/alerts/[id]` are the queue and the working surface. Conventions future work must
  keep:
  - **One writer for alert state.** Only `alert-workflow.ts` sets `state`, `priority`,
    `delivery_attempts`, `assigned_to_user_id`, `acknowledged_*`, `escalated_at`,
    `escalation_count`, `resolved_at`, `resolution` or `suppression_reason`. `ALERT_TRANSITIONS` is
    the state machine; a move that is not in the table is refused, including a no-op.
  - **Routing is a policy, not a preference.** `routeAlert` computes priority from stored values
    and returns the sentence that explains it. Confidence may only cap a priority, never raise one.
    The explanation is stored on the alert. Do not let a page, an action or a form set priority.
  - **Raising is idempotent and transactional.** `raiseAlertForFinding` runs inside the finding's
    transaction and relies on the unique index on `finding_id`; if the alert cannot be written the
    finding rolls back and the events stay pending, so the next pass retries both.
  - **Delivery is claimed, never assumed.** `deliverAlert` claims a row with a conditional update
    before notifying. A second worker gets `skipped`. A delivery failure is stored with its reason
    and retried within the attempt bound; it is never reported as delivered.
  - **In-app is the only channel.** There is no email, SMS, push or webhook sender. Notification
    bodies carry the reference, level, severity and confidence only — never notes, resolutions or
    the subject's identity. Do not add "email sent" copy anywhere.
  - **The subject never receives an alert about themselves** and nothing here restricts them.
  - **Escalation is time-based and bounded.** `escalateDueAlerts` escalates an alert at most once
    (urgent 30m, high 2h, normal 24h, low 72h) and is a no-op on a second pass. Manual escalation
    needs a written reason.
  - **Every alert mutation records an activity row and an audit event** in the same transaction.
  - **Each alert form gets a unique textarea id** (`alert-ack-note`, `alert-assign-note`,
    `alert-note`, `alert-escalate-note`, `alert-resolution`, `alert-suppress-reason`,
    `alert-reopen-note`), because several share the field name `note`.
  - **Maintenance steps run in isolation.** `runMaintenance` records a failing step as `failed`
    with its error and continues; do not reintroduce an unguarded step.

- OLAJI milestone 4 complete (of 8): behavioural baselines, sequences, reviewer conclusions and
  rule governance. `src/modules/olaji/baselines.ts` (subject's own history), `anomalies.ts` (nine
  baseline rules + one sequence rule), `coordination.ts` (related findings), `intelligence.ts`
  (the report), `rules.ts` (registry and pause/resume); migration `0018` adds `risk_review_outcome`,
  `risk_findings.review_outcome` and `security_rule_settings`. Conventions future work must keep:
  - **A baseline is one subject's own history.** No population baseline, no cross-subject
    comparison, no risk score that follows a person between rules. `summariseBaseline` refuses
    below 14 windows or 10 events; keep those gates rather than lowering them to make a demo fire.
  - **The band includes the busiest window.** `upperBound = max(median, mean + 2σ, windowMax)` and
    a finding needs `ratioFloor` above it. Dropping the max term re-introduces false positives for
    any subject whose activity arrives in regular spikes.
  - **A baseline rule names what already covers it.** `coveredBy` must reference a shipped
    threshold rule; the anomaly pass records nothing when that rule already has a finding for the
    same subject in the same window. A unit test refuses a dangling reference.
  - **A rule is identified by its policy key**, not its signal type: settings, audit metadata and
    history are keyed on `olaji.<area>.<name>`. Findings keep `signal_type` for display and
    `policy_key`/`policy_version` for provenance; do not merge the two ideas.
  - **Thresholds are not editable at runtime.** `security_rule_settings` stores only
    `enabled`/`reason`. A threshold or window change is a code change with a policy version bump.
  - **A conclusion and its state move together.** `OUTCOME_STATUS` is the only mapping, and the
    `risk_findings_outcome_consistency` check enforces it. A closed decision is a record: refuse to
    overwrite it with a different conclusion. The conclusion must never feed back into detection.
  - **Parameterised expressions cannot be repeated in `GROUP BY`.** Postgres compares the parse
    tree, and a re-rendered `sql` fragment binds new parameters, so group by output position
    (`.groupBy(subjectColumn, sql`2`)`) or the query fails with "must appear in the GROUP BY
    clause". This is the bug that cost the first run of the baseline suite.
  - **The report counts rows, not intentions.** Empty days render zero, a rule with no reviewed
    findings says so, and per-rule conclusions are withheld below `MIN_AGGREGATE_COHORT` (5).
    Never add an estimated trend, a score or a sample row.
  - **Grouping is a reading aid.** `groupFindings` requires one subject and two different rules;
    it never merges findings, changes access or raises an alert. Related findings cite the
    reference that links them (`same_organisation`, `same_integration`, `same_account`,
    `same_application`).
  - **Exporting the report is audited.** `security.intelligence.exported` records the range and row
    count; the CSV carries aggregates only, never a subject identifier.
  - **E2E registration needs a sign-out first.** `/register` and `/sign-in` redirect an
    authenticated visitor, so a spec that registers two accounts must sign out between them
    (`signOutIfNeeded` in `tests/e2e/olaji-baselines.spec.ts`).

- OLAJI milestone 5 complete (of 8): outbound notification channels, controlled multi-channel
  delivery and on-call escalation. `src/modules/olaji/channels/` holds the contract (`contract.ts`),
  adapters (`resend.ts`, `africastalking.ts`, `pagerduty.ts`, `stub.ts`, `http.ts`), the status
  resolver (`config.ts`), destinations (`destinations.ts`), the pipeline (`delivery.ts`), receipts
  (`receipts.ts`), the roster (`on-call.ts`), message building (`messages.ts`) and administration
  (`admin.ts`); migration `0019_outbound_notifications` adds `security_channels`,
  `security_destinations`, `security_deliveries`, `security_delivery_receipts` and
  `security_on_call_entries` plus three enums. Conventions future work must keep:
  - **Six statuses, one of which sends.** `resolveChannel` is the only place that decides what a
    screen may claim: `not_implemented`, `not_configured`, `disabled`, `configured_unverified`,
    `verified`, `temporarily_unavailable`. Only `verified` sends. A saved row, a present env var or a
    switched-on channel is never enough on its own — an accepted test delivery is.
  - **Credentials live in the environment, per send.** `security_channels` stores the provider name
    and a sender identity, never a key. `resolveProvider` reads env and returns an adapter or a
    reason; it never writes a secret anywhere. A new provider is a new adapter file plus a name in
    `IMPLEMENTED_PROVIDERS`, not a database value.
  - **The stub is refused in production.** `SECURITY_NOTIFY_*_PROVIDER=stub` exists so the pipeline
    runs in tests and locally with nothing leaving the machine; `NODE_ENV=production` refuses it
    rather than pretending to deliver.
  - **`accepted` is not `delivered`.** Only a signature-verified receipt may set `delivered`, and the
    copy says what the provider means: email delivered = the receiving server took it; pager
    delivered = the incident exists. Never claim a person read, saw or acknowledged anything.
  - **A provider without a signature scheme is not accepted.** Africa's Talking callbacks are
    refused; do not add an "unsigned allowed" branch for convenience. Svix timestamps are checked
    (5 minutes) and PagerDuty replays are handled by the unique event id.
  - **A destination must be proven.** Six-digit code, HMAC with the deployment pepper
    (`SECURITY_NOTIFY_CODE_SECRET`, falling back to `IP_HASH_SALT`), 15-minute expiry, five attempts,
    never returned to the browser, cleared when the value changes. The confirmation message is the
    only message allowed to an unverified destination.
  - **Messages are built from a narrow fact set.** `buildAlertMessage` receives no finding, evidence,
    note or subject, so private investigation content has no path into an email or SMS. The link
    requires a session and the read permission; a forwarded message grants nothing.
  - **Planning is transactional, sending is claimed.** Rows are planned inside the transaction that
    marks an alert delivered, unique on `alert:<id>:<channel>:<generation>:<recipient>`. Sending
    claims with a conditional update, so two workers cannot send one row, and a stale claim is
    requeued by `recoverStaleClaims`.
  - **One channel failing touches only its row.** In-app is written before any external attempt, so
    an unreachable phone cannot make an alert invisible. Acknowledge/resolve/suppress cancels
    pending messages in the same transaction.
  - **The roster never widens access.** Only active `owner`/`admin` accounts with a confirmed
    destination on that channel may be on call; escalation plans generation 2 for the roster rather
    than for everyone. Positions are an order, not a slot.
  - **Policy is versioned in code.** `SECURITY_CHANNEL_POLICY` (v1) holds the per-priority channel
    plan, quiet hours (22:00–06:00 Africa/Lagos, deferring rather than dropping, never urgent or
    in-app) and the four-channel bound; `DELIVERY_POLICY` (v1) holds the five-attempt bound, the
    1/5/20/60-minute backoff, the five-minute claim timeout and the 180-day history retention.
    Operators can switch a channel on or off and pick an implemented provider — nothing else.
  - **Every change has a written reason.** `configureChannel` requires 10–500 characters, audits the
    actor and the previous state, and clears verification when the provider or sender changes.
    Changing a provider is a new proof, not an inherited one.
  - **Maintenance owns the clock.** `security.deliveries_sent`, `security.deliveries_recovered` and
    `security.deliveries_purged` are the only scheduled paths; each is isolated and dry-run aware.

- OLAJI milestone 6 complete (of 8): controlled security response, containment governance and
  recovery. `src/modules/olaji/response/` holds the allowlist (`catalogue.ts`), payload binding
  (`payload.ts`), the lifecycle (`proposals.ts`), the single execution path (`execution.ts`),
  containment and recovery (`containment.ts`), console reads and the maintenance pass (`queue.ts`)
  and the display vocabulary (`labels.ts`); migration `0020_security_responses` adds
  `security_response_proposals`, `security_response_approvals`, `security_response_activity` and
  `security_recovery_tasks` plus six enums. Pages: `/admin/security/responses` and
  `/admin/security/responses/[id]`, with the proposal entry point on each finding page. Conventions
  future work must keep:
  - **A response may only do what the catalogue lists.** `RESPONSE_ACTIONS` holds four actions, each
    backed by an existing service on one identified record: `session_revoke`, `session_revoke_all`,
    `integration_token_revoke`, `integration_principal_suspend`. Adding an action means adding a
    real service and an entry — never a free-form "run this" path. Account suspension, organisation
    or membership changes, billing, opportunity publication and record deletion are excluded by
    design, not deferred.
  - **Propose → approve → execute are three separate acts, and each has its own permission.**
    `platform.security.manage` proposes and executes, `platform.security.approve` decides. The
    requester can never decide or execute their own proposal; that check lives in
    `decideResponseProposal` and `executeResponseProposal`, not in the interface.
  - **The payload is bound, not described.** `computePayloadHash` covers action, target type, target
    id, subject and the observed target state. Submission re-reads the target and refreshes the
    digest; every approval records the digest it saw; execution recomputes it and refuses on any
    mismatch. Never add a code path that trusts the row without re-hashing it.
  - **Approval is not execution, and expiry is real.** The approval window is 24 hours
    (`RESPONSE_POLICY`); an approved proposal past it moves to `expired` and cannot run. A rejected,
    expired or failed proposal is final — do not add a revive path.
  - **Two approvals for broad actions.** `session_revoke_all` and `integration_principal_suspend`
    need two independent approvers; the narrow single-record actions need one. One person contributes
    one decision (unique on proposal + approver), and only approvals bound to the current digest
    count toward the threshold.
  - **Execution fails closed and never invents an effect.** `executeResponseProposal` claims with a
    conditional update (`approved` → `executing`), re-checks approvals and target state, calls the
    module service that owns the record, then re-reads the target and records only what it observed.
    A changed target, a lost claim, an unreadable target or a missing permission stops the action.
  - **The scheduler never stands in for a permission.** The maintenance pass executes only
    `autoExecute` actions that need no operator permission; anything needing
    `platform.integrations.manage` waits for a person who holds it. The runner opens recovery tasks
    instead of resuming a principal itself.
  - **Containment is bounded and recovery is compare-before-restore.** A reversible action carries
    `containment_until` (5 minutes to 24 hours, clamped from the request). At the deadline
    `processDueContainments` records the truth and opens a `security_recovery_tasks` row. A restore
    only resumes a principal that is still exactly as the response left it; if another administrator
    changed it, OLAJI refuses and leaves the decision to a person.
  - **An interrupted execution is recovered by asking the target.** `recoverStaleExecutionClaims`
    completes the proposal when the intended state is already present and releases the claim when it
    is not, bounded by `RESPONSE_POLICY.maxExecutionAttempts`.
  - **Every transition is written twice.** `security_response_activity` is the proposal's own
    timeline; `audit_events` (`security.response.*`) is the platform record. Response actions are
    deliberately not re-ingested as OLAJI events, so a response can never trigger detection about
    itself.

- OLAJI milestone 7 complete (of 8): cross-case intelligence, investigation SLA and escalation.
  `src/modules/olaji/relationships.ts` (link lifecycle and claim verification),
  `src/modules/olaji/correlation.ts` (deterministic suggestions), `src/modules/olaji/sla/`
  (`policy.ts`, `clock.ts`, `escalation.ts`) and `src/modules/olaji/investigations.ts` (dashboard
  reads); migration `0021_investigation_intelligence` adds `security_case_relationships`,
  `security_case_sla_clocks`, `security_case_sla_events` and `security_case_escalations` plus eight
  enums. Pages: `/admin/security/investigations` and the SLA/escalation section on
  `/admin/security/cases/[id]`. Conventions future work must keep:
  - **A link is a suggestion until a person confirms it.** `createRelationship` stores `suggested`,
    `confirmRelationship` is the only path to `confirmed`, and a withdrawn link is never revived.
    Correlation never confirms anything, and nothing in the UI treats a suggestion as a fact.
  - **Claims are verified against stored references.** `verifyRelationshipClaim` re-reads both
    cases' findings before a typed link is accepted and refuses with a reason when the evidence does
    not support the type. Only `operator_defined` is exempt, because it is explicitly a judgement.
  - **The pair is canonical.** `canonicalPair` sorts the two ids, so the same cases cannot be linked
    twice in either direction, and the unique index enforces it.
  - **Correlation reads structured references only.** Account, organisation, integration principal,
    source event and signal type — no model, no similarity score, no identity inference. Every pass
    is bounded (90 days, 50 cases, 25 candidates, 200 findings) and inserts nothing on a re-run.
  - **The SLA is policy in code, and the clock is a row.** `SLA_POLICY` (v1, `olaji.investigation.sla`)
    holds every window; `judgeClock` is pure and takes case facts plus the stored clock. Business
    minutes run in Africa/Lagos wall clock with a fixed +60 offset. Never compute a deadline in a
    page or an action, and never trust a stored state without re-judging it.
  - **Refresh inside the workflow.** `refreshSlaClock` is called from `case-workflow` after every
    change, so a deadline cannot drift from the record it describes. `startSlaClock`,
    `restartSlaClock`, `pauseSlaClock` and `resumeSlaClock` are the only other writers, and each
    writes a `security_case_sla_events` row.
  - **A pause costs time, not the deadline.** Paused seconds are added to every target, a pause
    needs a reason and an actor, and a breached clock stays breached — closing a case late does not
    erase the miss.
  - **Escalations are unique and honest.** One row per clock, target and kind (unique index), so a
    re-run raises nothing twice. `processSlaEscalations` counts what it did and never claims a
    delivery; the in-app notification is the only channel, and outbound delivery stays with alerts.
  - **No merge, no bulk action, no cross-organisation read.** A `duplicate` suggestion is a prompt
    for a person. Reading any of this needs `platform.security.read`; every write needs
    `platform.security.manage`, checked in the service.
  - **The dashboard counts rows.** `/admin/security/investigations` reports stored counts and says
    so; do not add a trend, a projection or an estimate.

- OLAJI milestone 8 complete (of 8): the organisation security console and tenant isolation.
  `src/modules/olaji/organisation/` holds `access.ts` (two tenant permissions), `console.ts`
  (tenant-scoped reads, overview, report, the exclusive-case rule), `settings.ts` (preferences and
  their audit event), `notify.ts` (one in-app notification) and `csv.ts`; migration `0022` adds
  `organisation_security_settings`. Surfaces: `/organisations/[slug]/security`,
  `.../security/settings` and `.../security/export`. Conventions future work must keep:
  - **The tenant predicate is in the SQL.** Every read filters on `organisation_id` in the query, and
    no function takes a finding, case, alert or event id. The only accepted identifier is the
    organisation, re-checked against the actor's stored, active membership. Never add a
    `getFindingById`-style helper for a tenant surface.
  - **`org.security.read` is not a platform permission.** A platform owner with no membership is
    refused exactly like a stranger, with one sentence that does not reveal whether the organisation
    exists. `reviewer` has neither tenant permission.
  - **A shared case is a platform case.** `exclusiveCaseFilter` withholds a case from the tenant
    unless every finding on it names this organisation and no other subject. Its reference, title,
    resolution and deadlines go with it; the tenant's own finding stays visible and says it is part
    of a wider investigation.
  - **Preferences narrow; they never widen.** `member_detail` decides summary versus detailed for
    ordinary members only, and `contact_user_id` must be an active member of _this_ organisation,
    checked before the write. There is no column for a threshold, retention, channel or detection
    switch, so an organisation cannot disable a platform control by writing a row.
  - **Every change is audited with both values.** `organisation.security_settings.updated` records
    the previous and next state; the console shows those events and report downloads, nothing else
    from the audit trail.
  - **Notifications are in-app and carry no finding text.** `notifyOrganisationOfFinding` writes only
    when a contact is chosen and notifications are on. There is no email, SMS or push sender, and the
    copy says in-app rather than implying a channel.
  - **The export is aggregates, escaped and audited.** Counts by category, level, status and state;
    no subject, case or other tenant. `csvCell` defuses a leading `=`, `+`, `-` or `@` because the
    organisation name is user-supplied; the response is `no-store` and the download writes
    `organisation.security_report.exported`.
  - **A raw `max()` of a timestamptz is a string on node-postgres and a Date on PGlite.** Normalise
    in the module (`toDate` in `console.ts`) instead of trusting `sql<Date>`; the browser suite
    against real PostgreSQL is what caught this, so keep an e2e run in the milestone's verification.
  - **Read-only means no form.** A member's settings page renders a notice, not a disabled form, and
    the service refuses the write anyway.

- Commercial launch, milestone 1 (pricing and entitlements) complete: the plan catalogue carries the
  approved prices (Starter ₦3,500, Pro ₦9,500, Business ₦25,000, Enterprise ₦75,000, Institutional
  ₦150,000, Custom quoted) and the approved allowances; `/pricing` publishes them from the database;
  every allowance is enforced in its owning module; `usage_counters`/`usage_events` meter flows and
  `GET /api/account/usage` reports both stocks and flows; the Contact Sales form writes
  `sales_enquiries` behind a rate limit. `drizzle/0023_pricing_entitlements.sql` updates existing
  databases, so a deployed instance must run `npm run db:migrate` to see the new prices.
- Commercial launch, milestone 2 (sales operations, entitlement coverage, subscription hardening)
  complete. Conventions future work must keep:
  - **A sales enquiry is worked, never silently edited.** Status moves go through
    `allowedTransitions()` in `src/modules/billing/enquiries.ts`; anything else is refused with
    `conflict`. Assignment, status and notes each write a `sales_enquiry_events` row and an audit
    row. Never add a path that rewrites history.
  - **Notes are staff-only and stay out of the audit log.** `sales.enquiry.note_added` records the
    note id and length, never the body. Do not widen the audit metadata.
  - **The inbox follows its own permission.** `platform.sales.manage` (owner, admin) gates the
    pages, the actions, the nav link and the assignee list. It is not the review-queue role; the
    inbox holds members of the public's contact details.
  - **Public confirmation states what happened.** `submitSalesEnquiry` returns `staffNotified` and
    `notificationFailed`; the form reports those instead of promising a reply. Keep it that way
    until an email provider exists.
  - **Paid exports are gated at the route.** `requireOrganisationEntitlement` runs before the report
    is built, and a refusal is `402` with `{ error, entitlement, planCode, upgradeTo }`. Never gate
    an export with a hidden button only.
  - **Coverage is declared, not assumed.** Add a row to `CAPABILITY_COVERAGE` when you ship an
    entitlement, or when you advertise one you have not shipped. `advertisedButNotOperational()`
    must keep telling the truth; the unit test fails if it drifts.
  - **The review page reads the catalogue, never the URL.** `/billing/upgrade` takes only a plan
    code, an interval and an organisation slug; price, blockers and the subscription to replace all
    come from `previewUpgrade()`. A blocked change carries no `supersedesSubscriptionId`.
  - **One checkout at a time.** `startCheckout` refuses a second pending checkout
    (`pending_checkout`) before it writes an invoice. Do not remove that guard to make a test pass.
  - **A closed usage period is archived with its reconciliation result.** `rolloverUsagePeriods()`
    is idempotent (`on conflict do nothing`) and records `reconciled: false` on a mismatch rather
    than hiding it. It runs from `runMaintenance`, not from a page.
- Commercial launch, milestone 4 (floating AURIELA assistant) complete. Conventions future work must
  keep:
  - **The panel is a surface, not a second assistant.** `floating-assistant.tsx` calls
    `askAurielaInlineAction`, which runs the same `answerQuestion` pipeline as `/auriela`. Never add
    retrieval, prompting or validation logic to the component; if the panel needs new behaviour, add
    it to the module and expose it through the action.
  - **Allowance figures come from the counter that charged the turn.** `ChatOutcome` carries
    `allowance: { used, limit }` and the panel prints it verbatim. Never compute "turns left" in the
    browser from a plan table.
  - **No anonymous turns.** Signed out, the panel explains why and offers sign-in plus the free
    catalogue. A turn must be charged to someone.
  - **Unavailable means catalogue search, not a disabled form.** When the provider is unconfigured,
    unsupported or missing a key, the panel states the reason and keeps the composer: a question is
    answered from the published catalogue, labelled `Catalogue search`, and charges no turn. Never
    render a sample answer, and never hide a capability that still works.
  - **The launcher only exists while the panel is closed**, so restoring focus after Escape has to
    happen in the `open === false` effect (after the re-render), not in the click handler. A
    `launcherRef.current?.focus()` inside `close()` silently targets `null`.
  - **It is hidden where it would duplicate.** `/auriela*` already is the assistant; the account
    routes are forms. Both are excluded in the mount component.
- Commercial launch, milestone 5 (AURIELA natural-language recommendations) complete. See
  `docs/AURIELA.md`. Conventions future work must keep:
  - **Parse first, model second.** `deriveSearchIntent` turns the question into structured filters
    before retrieval, and `recommendOpportunities` ranks the records deterministically. The same
    question must always produce the same list; never let the model choose or reorder records.
  - **A stated bound is only a bound when it is unambiguous.** No currency, no filter (there is no FX
    layer). A bare amount with no direction word ("₦5m grants") is not a bound. A deadline window is
    capped at 365 days. The word "us" is never the United States.
  - **Sector and stage are preferences, not filters.** They reorder the list and appear in the
    reasons; they must never remove a record the applicant could otherwise apply for.
  - **Statuses say "appears".** `appears_eligible`, `appears_ineligible` and
    `insufficient_information` come from the eligibility engine over a self-reported profile. The
    model receives the ranking and requirement labels only — never profile values — and no answer
    may present a status as a funding decision.
  - **No profile means catalogue basis.** A missing profile, matching switched off, or a refused
    organisation read is reported as `profileState`, and every card then says eligibility was not
    assessed. A refusal must degrade to a real search, not to an error page.
  - **A catalogue answer is free and labelled.** No provider means no charge and `mode: 'catalogue'`;
    the answer states in its own words that no AI explanation was generated.
  - **Recommendations are sources.** `validateAnswer` counts every recommendation as a referenced
    record, so the card list and the citation list can never disagree.
- Deliberately absent until they are genuinely available: live payments (`LIVE_MODE_SUPPORTED` is
  false), an email provider, an AURIELA provider, a malware scanner, object storage, hosted CI, and
  any A.E. deployment. Report them as absent, never as pending or "coming soon".
- Deliberately absent until their OLAJI milestones: account suspension or restriction, step-up
  verification, Web Push notifications, outbound webhooks and generic integrations, inbound
  replies to email or SMS, case merging and bulk case actions, an organisation-level case workflow
  or per-member security view, external delivery of organisation findings, and peer or cohort
  baselines (only a subject's own history is compared).
- Deliberately absent until their milestones: live payments, an A.E. deployment actually connected,
  outbound webhooks, OAuth client-credentials, refresh tokens.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
