# AGENTS.md — repository memory

## What this repository is

CARAVAN: a standalone funding and opportunities platform. It is not a module of E.V. or ULTRON.
Work only inside this repository.

## Current state

Foundation build (v0.1.0), the public platform, the core data model, the identity layer, the
opportunity registry, discovery/ingestion, the human review workflow, applicant readiness
with next actions, the commercial catalogue, enterprise administration and security hardening.
Branch `feat/caravan-foundation`, 2026-12-04. Discovery now spans 41 registered sources in
15 countries, with an AI reviewer assistant whose claims must quote the source document, and a
live end-to-end pilot against two UK government publishers (19 documents re-read, 18 drafts,
none published). Next.js 16 + React 19 +
TypeScript strict + PostgreSQL 17 + Drizzle + Auth.js (NextAuth v5), with unit, database and
browser suites (520 unit, 436 database, 61 public browser tests and 12 authenticated browser
tests passing locally).

Exists: the public website (home, about, how it works, who we serve, seven `/for-*` pathways,
opportunities catalogue and detail, contact, legal drafts, status), content model in `src/content/`,
SEO (metadata, sitemap, robots, Open Graph image), contact form with shared validation, environment
contract, database client, the core domain schema (54 tables, 39 enum types, check constraints, append-only
triggers, publication guard), idempotent reference seed, typed repositories, liveness and readiness
endpoints, security headers/CSP, structured logging with redaction, request IDs, payment mode
detection with a live-key safety gate, tooling and CI workflows.

Also exists: registration with email verification, sign-in and sign-out, password reset, server-side
sessions with revocation and idle expiry, account lockout, organisation role matrix, resource
ownership checks, `/account` and account APIs, auth audit events; funding-provider and opportunity
registry repositories, the lifecycle state machine with audit events, source provenance with
human-accepted evidence, and published-only public reads with search, filters and honest empty states.

Also exists: a discovery engine — a source registry with per-source domain allow-lists, an SSRF-safe
HTTP client (HTTPS only, per-hop validation with a pinned resolved address, size/timeout caps,
robots), RSS/Atom/JSON Feed/sitemap/HTML connectors, deterministic extraction with explicit
`ambiguous`/`invalid`/`not_stated` statuses, candidate persistence with provenance and an append-only
change log, duplicate assessment, a curated CSV/JSON import, draft-only ingestion (pending source,
pending claims), and a run log with per-run errors. Discovery is disabled by default and never
publishes.

Also exists: the human review workflow — reviewer grants with per-permission authority (no
reviewer role), an append-only decision trail, evidence accept/reject with a meaningful-excerpt
rule, claim conflict detection and resolution, duplicate confirmation with a non-destructive merge,
a seven-item verification checklist whose funder, programme and availability items cannot be waived,
publication as a separate permission gated on source freshness, material-change demotion to
`suspended`, `withdrawn` as a first-class state, source recheck tasks, and a `/review` queue and
record screen. Reviewer provisioning is a CLI action; nothing in the UI can grant authority.

Also exists: the application tracker — per-opportunity applications for an individual or an
organisation, 13 statuses with disjoint applicant and reviewer transitions, explicit confirmed
submission, versioned question responses, budget and funding request in integer minor units,
tasks with honest deadlines, applicant/internal notes, awards and disbursements kept apart from
plan, and a reviewer queue with a decision trail.

Also exists: the commercial catalogue — six proposed plans (Free, $19, $49, $99, $249, Custom),
price approval and retirement with independence rules, subscriptions with checkout, activation on
matching amount and currency, cancel/suspend/reinstate/plan-change, invoices in minor units, and
Paystack/Flutterwave adapters with signature verification. Nothing is on sale; no charge can be
made; adapters are exercised only with an injected fetch.

Also exists: the enterprise console — `/admin` overview with stored-row counts, application and
readiness review, organisation support list, commercial operations, integration registry with
connection tests and production approval, audit reading with redaction and CSV export, security
and data-governance fact pages, plus organisation self-service (`/organisation/**`) with
invitations (hashed tokens, expiry, rotation), members, reports, audit and settings.

Does not exist: transactional email delivery to real inboxes (outbox only), passkeys/SSO,
email change, account deletion or export, search ranking, file storage, notifications, background
jobs, a deployed scheduler (the endpoint `/api/cron/discovery` exists but nothing calls it in any
environment), partner API adapters, contact delivery, any deployment, any live or sandbox payment
transaction, any browser test of `/admin/**` or `/organisation/**`, and any retention job. Prices remain proposals; no plan is on sale. There is no opportunity record in any
environment: every published record ever rendered was a test fixture, and every discovery draft so
far was produced by a test fixture. Never describe these as working.

Sources of truth:

- `CARAVAN_MASTER_AUDIT.md` — audit, plus §13 (P02), §14 (P03), §15 (P04), §16 (P06-1)
- `docs/DATA_MODEL.md` — tables, invariants, lifecycle, seed provenance, migration workflow
- `docs/DISCOVERY.md` — discovery architecture, retrieval policy, extraction, dedupe, import, config
- `docs/DISCOVERY_SOURCE_POLICY.md` — which sources may be registered, and how they are removed
- `docs/DISCOVERY_VERIFICATION.md` — candidate → reviewer → published, and what is still missing
- `docs/REVIEW_WORKFLOW.md` — reviewer grants, evidence rules, checklist, freshness, sweeps, `/review`
- `docs/PUBLIC_PLATFORM.md` — public routes, content model and contact API
- `CARAVAN_CAPABILITY_REGISTER.md` — per-capability status
- `CARAVAN_VERIFICATION_LEDGER.md` — claim → method → observed result (§G P02, §H P03, §I P04, §J P05, §K P05-1, §L P06, §M P06-1, §N P07, §O P08)
- `docs/AUTHENTICATION.md` — accounts, sessions, roles, threat model, config
- `docs/AUTHORISATION.md` — access-context model and the full private read-path inventory
- `CARAVAN_RISK_REGISTER.md` — risks and mitigations
- `CARAVAN_IMPLEMENTATION_ROADMAP.md` — sequenced prompts P02–P21
- `docs/engineering/REPOSITORY_BASELINE.md` — what the repository actually contains, and the audit commands
- `docs/engineering/IMPLEMENTATION_STATUS.md` — prompt-level capability status with evidence
- `docs/engineering/DEVELOPMENT_STANDARDS.md` — standards, status vocabulary and the prompt workflow
- `docs/architecture/TECHNOLOGY_DECISIONS.md` — stack decision record and revisit triggers
- `docs/architecture/SYSTEM_ARCHITECTURE.md` — components, boundaries and the diagram
- `docs/architecture/OPPORTUNITY_DATA_GOVERNANCE.md` — field contract, provenance and states
- `docs/security/SECURITY_POLICY.md` — governing security policy (wins over `docs/SECURITY.md`)
- `docs/operations/DEPLOYMENT_STRATEGY.md` — target deployment, go-live checklist and blockers
- `docs/ENGINEERING_GOVERNANCE.md` — definition of done and honesty rules

## Conventions that must not regress

- Private repository functions take an `AccessContext` (a session-derived `Actor` or
  `systemContext(purpose)`) as the second argument and enforce ownership themselves. Do not add a
  private read that takes a bare id. See `docs/AUTHORISATION.md`.
- A route must resolve the caller with `getActor()`; it must never accept a user id as identity.
- `systemContext(purpose)` is the only way to build an internal context. It carries a
  `Symbol.for("caravan.system-context")` brand; never construct `{kind: "system"}` by hand, and never
  let a request body become a context.
- Evidence (`listSources`, `listSourceChecks`, `listEvidenceClaims`) is internal at every status. The
  public page reads `PublishedOpportunitySource` (url, title, type, last checked) and nothing else.
- Accepting a source requires a reviewer who is an active account with a verified email; the check
  runs inside the transaction. Do not relax it to "any user id".
- Never publish or attribute a listing to an archived provider; archive timestamps are set once.

## Commands

```bash
npm ci
npm run dev            # http://localhost:3000
# Run the unit suite with NODE_ENV=test and without AUTH_SECRET/DATABASE_URL inherited,
# otherwise health and auth-boundary tests see a real secret and a non-test environment.
npm run verify         # format:check + lint + typecheck + test:unit + build
npm run test:unit      # unit + API tests, no database
npm run test:db        # database integration tests, needs TEST_DATABASE_URL
npm run build && npm run test:e2e   # Playwright against the production build
npm run test:e2e:auth  # auth flows; builds, uses the test database and the mail outbox
npm run retention:run -- --dry-run     # report only; omit --dry-run to execute
npm run mfa:reset -- --email <address> --reason "<why>"   # clears TOTP and recovery codes
npm run db:generate / db:migrate / db:status / db:check
npm run db:seed        # reference data only, idempotent
npm run discovery:run -- --source <slug> [--dry-run]   # needs DISCOVERY_ENABLED + DISCOVERY_ALLOW_NETWORK
npm run discovery:run -- --due [--limit 5]
npm run discovery:run -- --source <slug> --import file.csv --format csv
CONFIRM_DB_RESET=reset npm run db:reset   # local only, name must end _dev/_test
```

Setup and troubleshooting: `docs/DEVELOPMENT.md`.

## Structure

```
src/app/                 App Router pages and route handlers (`/review` is internal, noindex)
src/content/             All public copy and page registry (never inline copy in components)
src/components/          UI primitives, navigation, home sections, forms
src/lib/                 cross-cutting: logger, errors, api-response, request-id, csp, rate-limit, version
src/modules/config/      env-spec.ts (declarative contract), env.ts, payments.ts
src/modules/database/    client.ts, schema/, seed/, repositories/, migrations.ts, errors.ts
src/modules/discovery/   config, retrieval/ (SSRF + HTTP + fetcher), connectors/, parsers/,
                         normalisation/, extraction/, deduplication/, repositories/, ingestion/,
                         import/, scheduling/, services/
src/modules/review/      permissions, authorisation, shared (freshness/hashing), evidence,
                         verification, changes, duplicates, assignment, queue
src/modules/auth/        Auth.js config, service, store, tokens, http helpers, actor resolution
src/modules/authz/       role matrix, organisation and resource authorisation
src/modules/accounts/    account overview, profile update, own-document listing
src/modules/health/      readiness model
src/modules/contact/     shared contact validation schema
src/proxy.ts             security headers, CSP nonce, request id (Next 16 proxy convention)
drizzle/                 generated SQL migrations and journal
scripts/                 db maintenance and destructive-operation guards
tests/{unit,api,db,e2e,e2e-auth}/ Vitest and Playwright suites
```

## Conventions and gotchas

1. **Configuration is declared once** in `src/modules/config/env-spec.ts`. Do not read
   `process.env` elsewhere; use `getEnv()` / `getEnvReport()`. Blank means missing. Never print
   values — only key names and states.
2. **Server-only modules** import `server-only`. Vitest aliases that marker to
   `tests/stubs/server-only.ts`, so tests can import server code directly. Do not remove the
   imports to make tests pass.
3. **Drizzle wraps driver errors.** Use `postgresErrorCode()` (walks the `cause` chain) and
   `toAppErrorFromDatabase()`, never `error.code` directly.
4. **Migrations are forward-only.** `npm run db:generate`, then review the SQL and append any
   hand-written triggers before applying. Production requires `ALLOW_PROD_MIGRATION=true`.
   `drizzle-kit` does not model triggers; the `caravan_*` functions and their triggers in
   `0001_core_domain.sql` are maintained by hand.
5. **Auth fails closed, and it fails honestly.** Without `AUTH_SECRET`, `/api/auth/*` returns 503
   `NOT_CONFIGURED`. Registration is refused unless an email transport is configured; the outbox
   transport is development-only. Never make a flow report success it did not achieve.
   `isAuthUsable()` lives in `src/modules/auth/readiness.ts` so readiness and route modules never
   import the Auth.js runtime; `getAuthHandlers()` imports it lazily.
6. **Vitest configs are `.mts`** because `package.json` has no `"type": "module"`. The `db` project
   loads `.env.local` via `scripts/load-env.ts` and then strips optional integration variables so
   the suite always tests the "foundation only" environment.
7. **Database tests need `CREATEDB`** on the test role: the migration suite creates and drops a
   temporary database.
8. **Playwright** starts `npm start` on port 3100, so run `npm run build` first; set `E2E_BASE_URL`
   to test an existing deployment.
9. **Every page is dynamically rendered** because the CSP nonce only reaches script tags during
   dynamic rendering. Removing `export const dynamic = "force-dynamic"` from `src/app/layout.tsx`
   silently breaks hydration in production. See `docs/PUBLIC_PLATFORM.md`.
10. **Public copy lives in `src/content/`.** `tests/unit/content-integrity.test.ts` enforces the
    honesty rules: no testimonials, social proof, prices or funding amounts, and planned features
    marked as planned.
11. **Contact delivery is intentionally absent.** `POST /api/contact` validates and returns
    `503 NOT_CONFIGURED`; never make it report success until a real transport exists.
12. **Next 16 uses `proxy.ts`**, not `middleware.ts`. The proxy sets the CSP nonce and the request
    id on both request and response so handlers and clients agree on the id.
13. **Schema rules are enforced in PostgreSQL**, not only in TypeScript: publication needs a
    human-accepted source (trigger), history and audit tables are append-only (trigger), money is
    bigint minor units with a safe-integer ceiling (check). Do not weaken a constraint to make a
    repository call pass; fix the call.
14. **Repositories take the database as their first argument.** They are plain functions, not
    singletons, so tests can point them at a temporary database. See `docs/DATA_MODEL.md`.
15. **Seed data is reference data only.** Never add users, organisations, providers, opportunities
    or applications to the seed; fixtures for tests live in `tests/db/*.test.ts`.
16. **A JWT is not a session.** The token only carries `uid` and `sid`; every request resolves the
    `auth_sessions` row, and a revoked or idle-expired row means no session. Do not add
    authorisation claims to the token.
17. **Authorisation lives in `src/modules/authz/`.** Routes call `requireOrganisationPermission`,
    `requireDocumentAccess` or `requireApplicationAccess`; they never compare ids themselves.
    Foreign resources return 404, not 403.
18. **`AUTH_URL` or `AUTH_TRUST_HOST` is mandatory.** Auth.js throws `UntrustedHost` otherwise.
    Local development uses `AUTH_TRUST_HOST=true`; a deployment should set `AUTH_URL`.
19. **Opportunity lifecycle lives in the repository, not the route.** `transitionOpportunityStatus`
    requires a system context with the `admin_console` purpose and rejects illegal jumps with `CONFLICT`.
    Verified and published rows additionally need a human actor and accepted source evidence at the
    database level. Never add a route that lets a caller supply the actor.
20. **Public catalogue queries are published-only.** `searchPublishedOpportunities` and
    `findPublishedOpportunityBySlug` filter `status = published`; anything else is a 404. Closed records
    stay visible as an archive but `src/modules/opportunities/availability.ts` labels them `closed`, so
    the page never implies a programme is live.
21. **Search terms are escaped, not interpolated.** Wildcards in user input are escaped before the
    `ILIKE` clause; date and money filters use Drizzle operators (`gte`, `lte`), never raw `sql` strings.
22. **Auth browser tests use `playwright.auth.config.ts`.** The dev server's HMR socket is blocked
    in this environment, which prevents hydration, so the suite serves a production build with
    `NODE_ENV=development` (outbox allowed) against the test database and a per-run secret.

23. **Discovery is draft-only.** `systemContext("discovery")` may create an unverified provider, a
    draft, a pending source and pending claims; it cannot accept evidence, verify, publish, update a
    draft or provider, record a source check or resolve a match. Do not widen the purpose list in a
    repository to make a pipeline step pass. See `docs/DISCOVERY.md` §1.
24. **Never fetch a URL without the policy.** All outbound retrieval goes through
    `createFetcher`/`createNodeHttpClient`, which enforce HTTPS, the per-source allow-list, per-hop
    SSRF checks with a pinned address, size and timeout caps. Do not add `fetch()` calls, and do not
    add an adapter that fetches.
25. **A found value is not a verified fact.** Extraction returns `found`, `ambiguous`, `invalid` or
    `not_stated`; only `found` reaches a draft, and a draft is still unverified. Never infer a
    currency, a deadline or an eligibility from context, and never let page text act as an
    instruction.
26. **Discovery observations are append-only.** `discovery_candidate_changes` and
    `discovery_run_errors` reject `UPDATE`/`DELETE` by trigger. Correct a mistake by recording a new
    observation or a reviewer decision, not by editing history.
27. **Discovery is off by default.** `DISCOVERY_ENABLED` and `DISCOVERY_ALLOW_NETWORK` are separate
    switches, and tests inject a fetcher rather than reaching the internet. A run that was refused
    must report the reason, never a success.

## Working rules

1. Status vocabulary is strict: IMPLEMENTED, TESTED, VERIFIED, PARTIALLY_IMPLEMENTED, SIMULATED,
   BLOCKED, NOT_IMPLEMENTED. Unit tests never justify VERIFIED; that needs an exercised deployment.
2. Never fabricate opportunities, integrations, customers, revenue or metrics. Fixtures are
   synthetic and labelled.
3. AI-discovered opportunities can only reach `DISCOVERED`. Human review plus stored source
   evidence is required for `VERIFIED` and `PUBLISHED`.
4. Payments: sandbox only. No real charges. Live keys are unsafe unless `BILLING_LIVE_ENABLED=true`
   and a recorded approval exists.
5. Frontend changes are functional only until P19 (consolidation, responsive, accessibility).
6. Every capability change updates the ledger and the capability register.
7. Review authority is a grant, never a role. Provisioning is CLI-only and needs a verified
   operator; every grant change writes `reviewer_events` and `audit_events`. Suspension takes
   effect on the next request, not the next sign-in.
8. Nothing may move a record to `verified` or `published` without an `Actor` (session-derived) and
   the specific permission. A `SystemContext` is refused for those two states. Never add an
   "auto-approve" path, not even behind a flag.
9. Review history is append-only in the database (triggers on `evidence_decisions`,
   `review_decisions`, `opportunity_status_history`, `reviewer_events`). Never write an UPDATE or
   DELETE against those tables; correct a decision by recording another one.
10. A failed source check updates `last_attempted_at` only. Only a successful check moves
    `last_checked_at`, `last_success_at` and `opportunities.last_source_checked_at`.

## Next milestone

P10 — hardening and launch readiness (roadmap P17–P19): browser coverage for the administrative
and organisation surfaces, MFA for operator accounts, shared rate limiting, read-access auditing,
a retention job that acts on the documented policy, and the responsive/accessibility sweep. Open
owner decisions: hosting, managed PostgreSQL provider, transactional email provider, licence,
AI-assisted discovery scope, reviewer staffing, and the location of the Freebuff programme
specification.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Gotchas learned in Prompt 11 (discovery pilot)

- The unit suite inherits the caller's shell. Run it with `NODE_ENV=test` and without an
  exported `AUTH_SECRET`/`DATABASE_URL`; `tests/api/auth-boundary.test.ts` now clears the secret
  itself, but the health test still reads `NODE_ENV`.
- `opportunities_slug_format` allows only `[a-z0-9]+(-[a-z0-9]+)*`. Build slugs with
  `slugWithSuffix()`; slicing a slug after `slugify()` leaves a trailing hyphen and the insert
  fails with `23514`.
- A labelled date must be read forward from its label. A look-back window picks up the opening
  date printed just above "Closing date".
- `runSource` records a thrown error as `failed`; `startRun` reclaims runs whose
  `coalesce(started_at, created_at)` is older than 30 minutes, so never hand-delete a stuck run.
- Live pilots need `DISCOVERY_ENABLED=true DISCOVERY_ALLOW_NETWORK=true`, and scripts must run
  with `npx tsx --conditions=react-server` or `server-only` throws.
- Only sources with `status = active` can run; activation requires a recorded terms and robots
  review (`npm run source:govern -- review …`).
- A `listing_page` link outside the source's `allowed_domains` is refused before retrieval and
  counted in `rejected_count`; it must not be recorded as a failed document.
- A page whose every title candidate is chrome (cookies, skip link, "page not found") yields no
  title, so no draft is written. Do not add a fallback that resurrects the banner text.
- `npm run drafts:remediate -- --source <slug>` re-derives existing drafts from their live pages
  (dry run unless `--apply`); it touches `draft` rows only.
- Governance decisions live in `governance/source-governance.manifest.json`. Change a source's
  status, listing URL, interval or restrictions there and run `npm run source:manifest -- plan`
  then `-- apply --confirm`; do not hand-edit `discovery_sources`. `apply` is idempotent and
  refuses a stale review, a domain mismatch and an approval on prohibited terms.
- A run fetches `opportunities_url` when set and `base_url` otherwise. Set `opportunities_url` to
  the page a reviewer actually approved; `base_url` stays the publisher identity.
- Nigerian publisher pages are not yet publishable: the summary comes from page chrome and
  listing filters pick news/nav links (P19.2). Keep their drafts in `draft`.

## Gotchas learned in P09/P10

- Drizzle's raw `sql` template does not serialise `Date` for `db.execute`; bind
  `date.toISOString()` and let PostgreSQL cast.
- `sql`${col} = any(${array})`` expands to a tuple (`any(($1, $2))`); use
  `inArray(col, array)` instead.
- Zod 4 `z.record(z.enum(...), ...)` demands every key; use `z.partialRecord`
  for a sparse map.
- The eligibility profile country is a foreign key: tests must use a seeded
  country (`NG`, `GB`), not an arbitrary ISO code.

## Gotchas learned in P12.5

- `/api/v1/profiles` accepts `PUT`/`PATCH` only. A client that posts to it gets a
  405, which the UI surfaces as the generic "request could not be completed".
- A route that resolves `getActor`/`getDatabase` itself cannot be tested at the
  authorisation boundary. Export a `createXRoute(deps)` factory (as
  `/api/v1/readiness/claims`, `/api/v1/actions` and `/api/v1/actions/plan` do)
  and keep a thin `export const POST = …` for Next.js.
- Readiness never scores. `readinessSummary` returns a five-value outcome; a
  numeric score would read as a probability the platform cannot support.
- A readiness claim cannot upgrade a document that needs checking; it stops at
  `needs_review`. Requirement codes taken from the profile (country, objectives)
  cannot be claimed at all.
- `buildActionPlan` copies the opportunity's stated close into `dueAt` and leaves
  it `null` for a rolling programme. No other date may be produced.
- Funding amounts are stored per stated figure in `opportunity_funding_amounts`
  with the sentence they came from; `opportunity_evidence` keeps
  `excerpt_text`/`excerpt_start`/`excerpt_end` so a reviewer reads one sentence.
- The auth browser suite helpers now live in `tests/e2e-auth/helpers.ts`
  (`registerVerifiedUser`, `signIn`, `latestToken`); reuse them instead of
  copying the outbox logic.

## Gotchas learned in P12

- The SSRF-safe client pins DNS by supplying a `lookup`. Node asks that lookup
  for a single address _and_ for the whole list (`all: true`) depending on
  dual-stack selection; answering only the single shape fails every real request
  with `ERR_INVALID_IP_ADDRESS`. Answer both.
- `npm run discovery:run` needs `--conditions=react-server`; the npm script now
  carries it, so run the script rather than `npx tsx scripts/discovery-run.ts`.
- A source is only runnable after a recorded compliance review
  (`npm run source:govern -- review … --terms permitted --robots permitted
--evidence <https url>`) followed by `activate`. Seeding leaves sources
  `paused`.
- `opportunities.last_source_checked_at` moves only on a human source check or
  source acceptance, never on an automated fetch. Freshness questions about a
  machine run must read `opportunity_sources.last_success_at`.
- Browser tests run against `DATABASE_URL`; the auth browser config instead uses
  `TEST_DATABASE_URL`, so point both at the same scratch database when a
  reviewer-session test needs the seeded data.

## Gotchas learned in P11

- `server-only` modules throw under plain `tsx`. Scripts that import the
  repositories must run with `npx tsx --conditions=react-server <script>`.
- Next.js refuses two sibling dynamic segments with different parameter names.
  `/api/v1/opportunities/[slug]` already exists, so reviewer routes live under
  `/api/v1/review/opportunities/[id]/…` instead of `opportunities/[id]`.
- Drizzle's raw `sql` template does not serialise `Date` even for a
  `timestamptz` comparison; bind `date.toISOString()` and cast.
- `audit_events_user_actor` requires a non-null user when `actor_type = 'user'`.
  Derive the actor type from the context: `actorIdOf(context) ? "user" : "system"`.
- Registering a discovery source no longer makes it runnable. Tests must call
  `activateSource()` from `tests/db/source-helpers.ts`, which records permitted
  terms/robots and walks the real lifecycle.
- A new table must be added to the inventories in `tests/db/migrations.test.ts`
  and `tests/db/schema.test.ts`, or those suites fail by design.
- Browser tests for the catalogue need `npm run e2e:fixtures` (with
  `E2E_FIXTURES_ALLOWED=1` and a scratch `DATABASE_URL`) before the server is
  started on that database. CI does this in the browser job.
- Signed-in browser tests need `npm run e2e:accounts` as well. It creates
  `e2e-applicant@caravan.test` (owns one workspace), `e2e-outsider@caravan.test`
  (belongs to none) and `e2e-reviewer@caravan.test` (granted
  `review_queue.read` + `review_opportunity.verify` only), all with password
  `Caravan-e2e-passphrase-1` unless `E2E_PASSWORD` overrides it. It refuses to
  run in production and without `E2E_FIXTURES_ALLOWED=1`. `tests/e2e/session.ts`
  signs in through the real form, so no session shortcut exists to rot.

## Gotchas learned in Prompt 08/09

- `getEnvReport()` memoises per process. Any test that changes `process.env` must call
  `resetEnvCache()` afterwards, or the next test sees the previous value.
- `tests/db/schema.test.ts` compares the full sorted table list. A new table needs the
  inventory updated in the same change, or the suite fails.
- A check constraint added to a Drizzle schema is not applied until a migration exists.
  `integration_records_connected_requires_success` lives in `drizzle/0024`; inserting
  `CONNECTED` without `last_success_at` fails at the database until it is applied.
- `createOrganisationForActor` writes its own audit event, so an organisation audit test
  must select by `eventType` rather than assume a single row.
- Integration adapters and connection tests take an injected `FetchLike`; the default path
  is the only one that touches a network, and no test does.
- Administrative routes follow the `createXRoute(deps)` pattern so authorisation can be
  tested without a session or a database.

## Gotchas learned in P20 (privacy, security and accessibility gates)

- Playwright reuses an existing server on `E2E_PORT` (3100) unless `CI` is set. A manually started
  `next start` from an older build serves 500s for the new chunk names and every sign-in fails with
  no obvious error. Kill anything on 3100 before running the browser suite, or the failure looks
  like broken auth.
- The e2e fixture accounts must exist before the signed-in specs run: `npm run e2e:accounts` with
  `E2E_FIXTURES_ALLOWED=1`. Erasure tests tombstone emails, so a failed run can leave an account
  unusable — re-seed rather than debugging the login form.
- `tests/e2e/accessibility-gate.spec.ts` measures real rendered contrast and reflow. It catches
  token regressions (`text-white` on `bg-caravan-danger` is 2.2:1) and any `whitespace-nowrap` in
  the header, which breaks 200% text zoom.
- `checkVisibility()` is the reliable way to skip controls inside a collapsed mobile menu; their
  bounding box is zero and `getComputedStyle` still reports `display: block` on the child.
- Legal copy lives in `src/content/legal.ts` and drifts silently. When a feature ships, update the
  terms and cookie notice in the same change; the browser test only asserts that a draft date
  exists, not that the content is true.

## Gotchas learned in P21 (production hardening)

- Readiness has two decisions. `status` (`READY`/`DEGRADED`/`NOT_READY`) is about traffic and
  answers `503` only when the process cannot serve; `launch` (`GO`/`NO_GO`) is about whether this
  build may be opened to the public and lists every blocker. Do not gate a health probe on
  `launch`, and do not treat a `200` as a launch approval.
- `MFA_ENFORCEMENT` has no schema default on purpose. Unset means `required` under
  `NODE_ENV=production`. A test that expects optional behaviour must set it explicitly and call
  `resetEnvCache()` afterwards.
- `MFA_ALLOW_UNENROLLED_PRIVILEGED=true` is what lets the Playwright production server work:
  fixture accounts have no authenticator app. Readiness reports `DEGRADED` while it is set; never
  add it to a staging or production environment file.
- Reviewer actions in `STEP_UP_PERMISSIONS` need `requireStepUp`, not just `requireReviewer`. A new
  irreversible action belongs in that set, or it ships with session-only protection.
- `X-Forwarded-For` is ignored unless `TRUST_PROXY_HEADERS=true`. Rate-limit tests that change the
  flag must reset the env cache and must not rely on the header by default.
- `DATABASE_ALLOW_INSECURE=true` is the only way a local PostgreSQL connection passes the launch
  check; it lives in `.env.local` (gitignored). Removing it makes `launch` report a `database`
  blocker, which is correct, not a bug.
- `npm run db:verify-restore` refuses the live `DATABASE_URL` and fails on an empty database by
  design. To try it locally, point `RESTORE_DATABASE_URL` at the test database and expect the
  `audit_trail` check to fail on an empty one.
- Email is `EMAIL_PROVIDER=resend` with `RESEND_API_KEY` and `EMAIL_FROM`; `console` writes to
  `MAIL_OUTBOX_DIR` and is refused in production; `smtp` is recognised but unimplemented and is
  reported as incomplete. Every attempt lands in `email_deliveries` as a recipient digest.
- Migration count is 34. `tests/db/migrations.test.ts` and `tests/db/schema.test.ts` both assert
  the inventory, so a new table or migration needs all three updated together.

## Publishing to GitHub

- Publishing works through the OpenHands GitHub App token brokered to `git` by
  `~/.openhands/git-credential-helper`. There is no server-side push API; the sandbox agent server
  only exposes git reads.
- Two failures look alike and are not: `Invalid username or token` means the 8-hour token was
  revoked (re-authorise, or start a new conversation); `Permission ... denied` with `GET /user`
  returning 200 means the app is **authorised but not installed**, so it has no repository
  permissions. Check `GET /user/installations` — `total_count: 0` is the tell.
- A user token with no installation still reads public repositories anonymously, so a successful
  read never proves write access. Probe `POST /git/refs` and delete the probe branch.
- See `docs/operations/REPOSITORY_PUBLISHING.md` for the full decision table.
