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
npm run verify         # format:check + lint + typecheck + test + build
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

## 5. Security rules

- Every mutating operation needs a permission check (`authorizePlatform` or
  `authorizeOrganisation`) before any read or write.
- Parameterise SQL. Escape `LIKE` patterns (`escapeLikePattern`). Never interpolate user input into
  `sql.raw`.
- Audit sensitive actions through `recordAuditEvent`; never log secrets, tokens, document contents
  or full personal records.
- Keep provider credentials server-side. Nothing sensitive may reach a client component or a
  response body.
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
- Milestone 3 conventions future work must keep:
  - Extend `src/modules/opportunities/*` and `src/modules/taxonomy/*`; do not create a parallel
    opportunity store or a second taxonomy.
  - Reuse `publishBlockers()`, `availableActions()` and `canTransition()` instead of writing new
    permission or transition logic in pages or actions.
  - Any new opportunity column that changes what applicants rely on belongs in `CRITICAL_FIELDS`,
    so editing it reopens review.
  - Providers and sources are still created outside the UI; publication without a source must stay
    blocked until milestone 5 adds management.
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
- Next: milestone 4 — public catalogue, search and discovery. Extend `src/modules/discovery` and the
  catalogue pages; keep the public read path restricted to published, verified, non-deleted records.
- Deliberately absent until their milestones: provider/source management UI and ingestion, AURIELA
  runtime, eligibility matching, billing, provider portals, A.E. integration, full administration
  console.
