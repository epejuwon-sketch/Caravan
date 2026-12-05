# CARAVAN — Verification Ledger

| Field | Value |
|---|---|
| Document | CARAVAN_VERIFICATION_LEDGER.md |
| Baseline commit | `041943ae7f4ee060ec1ca39ee1985b4d95f97a96` |
| Ledger opened | 2026-12-03 |
| Rule | A claim enters this ledger only with the command, query or document that produced it |

## Status key

| Status | Meaning |
|---|---|
| VERIFIED | Reproduced from a primary artifact during this audit |
| TESTED | Exercised by an automated check, not accepted end-to-end |
| IMPLEMENTED | Code exists and is reachable, not independently exercised |
| PARTIALLY_IMPLEMENTED | Some path exists, others absent |
| SIMULATED | Behaves against mocks or test doubles only |
| BLOCKED | Cannot be checked without an owner input or external account |
| NOT_IMPLEMENTED | No artifact exists |
| NOT_EXECUTED | Check intentionally not run (safety, scope or no target) |

---

## A. Repository facts

| ID | Claim | Method | Observed result | Status |
|---|---|---|---|---|
| L-001 | The repository contains exactly one tracked file | `git ls-tree -r --name-only HEAD` | `README.md` | VERIFIED |
| L-002 | `README.md` is the single heading `# Caravan` | `cat README.md`; file size 9 bytes | `# Caravan` | VERIFIED |
| L-003 | History contains one commit | `git log --oneline`; GitHub commits API | `041943a Initial commit` (1 commit) | VERIFIED |
| L-004 | Only one branch exists locally and remotely | `git branch -a`; `git ls-remote --heads` | `main`, `origin/main` only | VERIFIED |
| L-005 | No tags exist | `git ls-remote --tags` | empty | VERIFIED |
| L-006 | Working tree is clean | `git status --short` | empty output | VERIFIED |
| L-007 | Clone is shallow and grafted | `git rev-parse --is-shallow-repository`; log annotation | `true`; commit marked `(grafted)` | VERIFIED |
| L-008 | No stashes and no dangling objects | `git stash list`; `git fsck --lost-found` | both empty | VERIFIED |
| L-009 | Object count is minimal | `git count-objects -v` | `in-pack: 3` | VERIFIED |
| L-010 | Remote is the public GitHub repository | `git remote -v`; GitHub API | `epejuwon-sketch/Caravan`, `private: false` | VERIFIED |
| L-011 | Repository size is effectively zero | GitHub API `size` | `0` (KB) | VERIFIED |
| L-012 | Repository was created on the audit date | GitHub API `created_at` | `2026-12-03T17:50:50Z` | VERIFIED |

## B. Absence checks (capabilities claimed in the brief)

| ID | Claim | Method | Observed result | Status |
|---|---|---|---|---|
| L-020 | No application source code | Tree listing plus `find` on the working copy | only `README.md` | VERIFIED |
| L-021 | No package manifest or build system | Search for `package.json`, `pyproject.toml`, `go.mod`, `next.config.*` | none | VERIFIED |
| L-022 | No frontend | No `app/`, `pages/`, `src/`, components or styles | none | VERIFIED |
| L-023 | No backend or API routes | No server entry point, no route directories | none | VERIFIED |
| L-024 | No database schema or migrations | No `migrations/`, `prisma/`, `db/`, ORM config | none | VERIFIED |
| L-025 | No authentication code | No auth dependency, middleware or session code | none | VERIFIED |
| L-026 | No payment integration | No Paystack/Flutterwave SDK, keys or webhook routes | none | VERIFIED |
| L-027 | No tests or test framework | No `tests/`, runner config or test files | none | VERIFIED |
| L-028 | No CI/CD | No `.github/` directory | none | VERIFIED |
| L-029 | No deployment configuration | No `Dockerfile`, `vercel.json`, `fly.toml`, `infra/` | none | VERIFIED |
| L-030 | No committed secrets | Full tree is one 9-byte README; no `.env`, no key files | none | VERIFIED |
| L-031 | No licence | GitHub API `license: null`; no `LICENSE` file | none | VERIFIED |
| L-032 | No security policy or contribution docs | No `SECURITY.md`, `CONTRIBUTING.md`, `AGENTS.md` | none | VERIFIED |
| L-033 | No simulated or demo data | No fixtures, seeds or mock providers | none | VERIFIED |
| L-034 | No marketing or analytics code | No pages, no analytics SDK, no consent code | none | VERIFIED |

## C. Boundary and cross-repository checks

| ID | Claim | Method | Observed result | Status |
|---|---|---|---|---|
| L-040 | E.V. was not modified | Only `git` reads and API `GET`s against `e.v`; no clone, no write | no write operations performed | VERIFIED (by action log) |
| L-041 | CARAVAN code is not hidden in E.V. | GitHub code search `caravan in:file repo:epejuwon-sketch/e.v` | `total_count: 0` | VERIFIED |
| L-042 | E.V. is a distinct project | API tree of the `e.v` root | Node `.mjs` files (`server.mjs`, `db.mjs`, `neon.mjs`, `verify.mjs`, …) | VERIFIED |
| L-043 | ULTRON was not touched | No access issued to any ULTRON resource | n/a | NOT_EXECUTED (no ULTRON repository in scope) |

## D. External facts used in planning

| ID | Claim | Method | Observed result | Status |
|---|---|---|---|---|
| L-050 | Paystack separates test and live keys by prefix | Official docs fetch | "Test keys are prefixed with `pk_test_` and `sk_test_`, while live keys are prefixed with `pk_live_` and `sk_live_`." | VERIFIED |
| L-051 | Paystack test mode involves no real money | Official docs fetch | "Test mode: For development and quality assurance. Transactions and API calls here don't involve real money." | VERIFIED |
| L-052 | Paystack secret keys must not be committed | Official docs fetch | "Don't commit your secret keys to git, or use them in client-side code." | VERIFIED |
| L-053 | Flutterwave has distinct Test and Live modes | Official docs fetch | "**Test Mode**: This mode does not require the use of real money and designed exclusively for testing purposes." | VERIFIED |
| L-054 | Flutterwave Live mode moves real money | Official docs fetch | "**Live Mode**: This mode is the production environment where real money, real transactions, and real operations take place." | VERIFIED |
| L-055 | Flutterwave authorises server calls with the secret key as bearer token | Official docs fetch | "To authorize API calls from your server, pass your secret key as a bearer token." | VERIFIED |
| L-056 | Nigerian controllers of major importance must register with the NDPC | Official NDPC guidance notice | "Registration of Data Controllers and Data Processors of Major Importance" issued "Pursuant to Sections 5d, 6(c), 44, 45 and 65 of the Nigeria Data Protection Act" | VERIFIED |
| L-057 | UK organisations processing personal data must pay a data protection fee | ICO official page | "Under the Data Protection Act 2018 organisations processing personal information are required to pay a data protection fee unless they are exempt." | VERIFIED |

Sources: https://paystack.com/docs/api/authentication · https://developer.flutterwave.com/v3.0.0/docs/authentication · https://ndpc.gov.ng/wp-content/uploads/2025/07/Updated-Guidance-Notice-on-Registtration-2024.pdf · https://ico.org.uk/for-organisations/data-protection-fee/faqs-data-protection-fee-payment-and-online-registration

## E. Checks intentionally not executed

| ID | Check | Reason | Status |
|---|---|---|---|
| L-060 | Application test suite | No test suite exists | NOT_EXECUTED |
| L-061 | Coverage measurement | No source and no runner | NOT_EXECUTED |
| L-062 | Build | No build system | NOT_EXECUTED |
| L-063 | Lint / typecheck | Not configured | NOT_EXECUTED |
| L-064 | Deployment verification | No deployable artifact and no environment | NOT_EXECUTED |
| L-065 | Payment provider connectivity | No integration; and the brief forbids real charges | NOT_EXECUTED (prohibited) |
| L-066 | Penetration test | No attack surface exists | NOT_EXECUTED |
| L-067 | Accessibility audit | No UI to audit | NOT_EXECUTED |
| L-068 | Load or performance test | No application | NOT_EXECUTED |
| L-069 | Data migration rehearsal | No data and no schema | NOT_EXECUTED |
| L-070 | Branch-protection read-back | GitHub API returned 403 for the available token | BLOCKED |

## F. Ledger integrity statement

- 12 repository facts verified directly from git and the GitHub API.
- 15 absence checks verified by exhaustive tree inspection, not by assumption.
- 8 external facts verified against official documentation.
- 0 capabilities verified as working, because none exist.
- **No entry asserts production readiness.** Absence of failing tests is recorded as absence of tests, not as a pass.

Every future milestone must append entries here before its status is raised in `CARAVAN_CAPABILITY_REGISTER.md`. A capability may not be marked VERIFIED on the strength of unit tests alone; it requires an exercised end-to-end run against a deployed environment.

---

## G. P02 foundation build evidence (branch `p02-foundation`, 2026-12-03)

Environment: Node 24, npm 11, PostgreSQL 17.12 local, Chromium 159 (Playwright 1.65.2).
All commands were run in the repository root with `.env.local` pointing at disposable local
databases (`caravan_dev`, `caravan_test`).

| ID | Claim | Method | Observed result | Status |
|---|---|---|---|---|
| G-01 | The application builds for production | `npm run build` | `✓ Compiled successfully`; routes `/`, `/_not-found` static, `/api/auth/[...nextauth]`, `/api/health`, `/api/health/ready`, `/status` dynamic; Proxy (middleware) active | VERIFIED (local build) |
| G-02 | Lint, formatting and types are clean | `npm run format:check`; `npm run lint`; `npm run typecheck` | `All matched files use Prettier code style!`; ESLint exit 0 with no output; `tsc --noEmit` exit 0 | VERIFIED |
| G-03 | Migrations apply to an empty database and are idempotent | `CONFIRM_DB_RESET=reset npm run db:reset`; `npm run db:migrate`; `npm run db:check` | reset → `migrations: {state: UP_TO_DATE, applied: 1, expected: 1}`; check → `state: READY`, `server: PostgreSQL 17.12`, `database: caravan_dev`, migrations 1/1 | VERIFIED |
| G-04 | Unit and API suites pass | `npm run test:unit` (project `unit`); `npm test` | unit project: 12 files, 90 tests passed; full run: 16 files, 116 tests passed | VERIFIED |
| G-05 | The baseline schema has the intended constraints | `psql -c '\d schema_metadata'`; information_schema queries in tests | `schema_metadata` PK on `key`, CHECK `schema_metadata_key_format` (`^[a-z0-9_.]+$`), CHECK `schema_metadata_value_not_blank`; `schema_metadata_history` FK → `schema_metadata(key)` `ON DELETE CASCADE`; index `schema_metadata_history_key_changed_at_idx` | VERIFIED |
| G-06 | Database integration suites pass, including failure modes | `npm run test:db` (project `db`) | 4 files, 26 tests passed: migration PENDING → UP_TO_DATE on a temporary database, constraint violations (23505/23514/23503), cascade delete, commit/rollback, readiness READY, readiness 503 on unreachable database, readiness 503 with `DATABASE_URL` missing | VERIFIED |
| G-07 | Browser tests pass against a production build | `npx playwright install chromium`; `npx playwright test` | 18 tests passed: home/status content, single `h1`, skip link focus, navigation, real 404 status, no horizontal overflow at 390/834/1440 px, health/readiness JSON, request-id echo, CSP and hardening headers, no `x-powered-by` | VERIFIED |
| G-08 | Production dependencies have no known vulnerabilities | `npm audit --omit=dev` | `found 0 vulnerabilities` | VERIFIED (point in time) |
| G-09 | CI and security workflows exist | `ls .github/workflows`; file review | `ci.yml` (verify + browser jobs with Postgres 17 service) and `security.yml` (dependency review, `npm audit`, CodeQL); Dependabot config present | IMPLEMENTED — **not executed on GitHub** |
| G-10 | No secrets are committed | `git status --short`; `.gitignore` review; `.env.example` review | `.env.local` ignored; `.env.example` contains empty values only; CI uses throwaway values | VERIFIED |
| G-11 | Auth routes fail closed | API tests + E2E | `GET /api/auth/session` → `503` with `error.code = NOT_CONFIGURED` | VERIFIED |
| G-12 | Payment safety gate rejects live keys without approval | Unit tests | `sk_live_*` without `BILLING_LIVE_ENABLED=true` → `safe: false`, reason names the flag; no charge code exists | VERIFIED |

### Defects found and fixed during verification

| ID | Defect | Evidence | Fix |
|---|---|---|---|
| G-D1 | Migration status reported `FAILED` on a database that had never been migrated, because PostgreSQL returns `3F000` (missing schema) rather than `42P01` (missing table) | `npm run db:migrate` first run: `before.state = FAILED` | `src/modules/database/migrations.ts` treats both codes as zero applied migrations; re-verified by reset + migrate |
| G-D2 | Drizzle wraps driver errors, so PostgreSQL codes were invisible to the error mapper | Constraint tests initially returned `code: undefined` | `postgresErrorCode()` now walks the `cause` chain; tests assert `23505`, `23514`, `23503` |
| G-D3 | Auth readiness reported `READY` when a secret existed but no provider was registered, while the route returned 503 | Code review | Readiness uses `isAuthUsable()` (secret **and** provider); detail text says the identity stage is pending |
| G-D4 | Next.js 16 rejects the `middleware` file convention | Build warning | Renamed to `src/proxy.ts` with a default `proxy` export |

### Not verified by this stage

| Item | Why | Status |
|---|---|---|
| Any deployment, preview or staging environment | No hosting account or pipeline execution | BLOCKED |
| Branch protection, secret scanning with push protection | Repository owner settings, not visible from the working tree | BLOCKED |
| Authentication, sessions, RBAC | Deliberately absent until P05 | NOT_IMPLEMENTED |
| Payment charges or webhooks | Deliberately absent until P14; live mode gated | NOT_IMPLEMENTED |
| Backup and restore | No managed database yet | NOT_IMPLEMENTED |

## H. P03 public platform evidence (branch `p03-public-platform`, 2026-12-03)

| ID | Claim | Method | Observed result | Status |
|---|---|---|---|---|
| H-01 | Every public route renders | `npm run build` then `curl -s -o /dev/null -w '%{http_code}'` on each route | `/`, `/about`, `/how-it-works`, `/opportunities`, `/opportunities?category=grants`, `/who-we-serve`, seven `/for-*` routes, `/contact`, `/privacy`, `/terms`, `/cookies`, `/status`, `/sitemap.xml`, `/robots.txt`, `/opengraph-image` → `200`; `/nope` → `404` | VERIFIED (local) |
| H-02 | Metadata is complete on public pages | curl of `/`; E2E assertions on `/`, `/about`, `/opportunities`, `/contact` | `<title>CARAVAN — Funding opportunities, verified first</title>`; `<link rel="canonical">`; `og:title`, `og:url`, `og:image` (1200×630), `og:site_name`, `og:locale`; `twitter:card=summary_large_image` | VERIFIED (local) |
| H-03 | Sitemap and robots are correct | `curl /sitemap.xml`, `curl /robots.txt`; unit tests | sitemap lists all registry pages with absolute URLs and excludes `/status` and `/api/`; robots allows `/` and disallows `/api/`, `/status`, `/account`, `/admin`, `/dashboard` | VERIFIED (local) |
| H-04 | No opportunity is presented as verified | E2E on `/opportunities` and `/opportunities?category=grants` | "0 verified opportunities", "No verified opportunities published yet", "No sample opportunities…"; no currency amounts in page text; `listPublishedOpportunities()` returns `[]` | VERIFIED (local) |
| H-05 | Contact API behaves honestly and safely | curl: GET, valid POST, invalid POST, wrong content type, cross-origin, 20 KB body; API tests | `405` (Allow: POST); valid → `503 NOT_CONFIGURED` "Nothing was sent or stored"; invalid → `400` with per-field messages; wrong type → `400`; cross-origin → `403`; oversized → `413`; response body never contains the submitted email or message | VERIFIED (local) |
| H-06 | Contact submissions are rate limited | API test: six valid submissions from one address | first five `503`, sixth `429` with `Retry-After` | VERIFIED (local) |
| H-07 | Unit and API suites pass | `npm run test:unit` | 16 files, 132 tests passed | VERIFIED (local) |
| H-08 | Database suites still pass | `npm run test:db` | 4 files, 26 tests passed | VERIFIED (local) |
| H-09 | Browser suites pass against a production build | `npm run build && npm start -- --port 3100`; `npx playwright test` | 41 tests passed: all routes, unique titles, one `h1`, heading order, canonical/OG, sitemap/robots, empty state, pathway content, contact validation and honest failure, legal draft labels, internal links, mobile menu (open/Escape/focus return/close on navigate), 390/834/1440 px overflow | VERIFIED (local) |
| H-10 | Formatting, lint, types and build are clean | `npm run verify` | Prettier clean; ESLint exit 0; `tsc --noEmit` exit 0; build succeeded | VERIFIED (local) |
| H-11 | No social proof, prices or funding amounts in public copy | `tests/unit/content-integrity.test.ts` | No testimonial/"trusted by"/customer/award copy; no `₦`/`£`/`$` amounts; FAQs answer "Is CARAVAN a funder?" and the guarantee question with "No." | VERIFIED (local) |


### Defects found and fixed during this stage

| ID | Defect | Evidence | Fix |
|---|---|---|---|
| H-D1 | Production HTML carried no CSP nonce, so `script-src 'nonce-…' 'strict-dynamic'` blocked every script and client components never hydrated | `curl /contact | grep -c 'nonce='` → `0`; mobile menu `aria-expanded` stayed `false`; contact submit produced no validation | Root cause: statically prerendered HTML cannot receive the per-request nonce. `src/app/layout.tsx` now sets `export const dynamic = "force-dynamic"`; re-checked `nonce=` present on script tags and both browser flows pass |
| H-D2 | A folder named `for-[slug]` is a static segment, not a dynamic one, so all seven pathway URLs returned 404 | `curl /for-individuals` → `404` while `/who-we-serve` linked to it | Replaced with seven explicit routes sharing `src/components/applicant-pathway.tsx`; every route returns 200 and is in the sitemap |
| H-D3 | Page-level `openGraph` metadata replaced the inherited block, dropping `og:image` on every page except the homepage | E2E: `meta[property="og:image"]` count `0` | `pageMetadata()` now sets an explicit 1200×630 image plus a Twitter image |

### Not verified by this stage

| Item | Why | Status |
|---|---|---|
| Publishing the branch to `origin` | `git push -u origin p03-public-platform` returned `403` ("Permission denied to epejuwon-sketch") with both the stored credential and `GITHUB_TOKEN`; the token has no OAuth scopes and lacks Contents: write. Commit `7a8f420` exists locally only | BLOCKED |
| Any deployed public site | No hosting or pipeline execution | BLOCKED |
| Contact delivery | No email provider, queue or storage exists | NOT_IMPLEMENTED |
| WCAG 2.2 AA conformance, screen-reader passes, contrast, zoom | Out of scope until P19 | NOT_IMPLEMENTED |
| Opportunity catalogue, search, accounts, applications, payments | Later milestones | NOT_IMPLEMENTED |

## I. P04 core data model evidence (branch `p04-core-data-model`, 2026-12-03)

| ID | Claim | Method | Observed result | Status |
|---|---|---|---|---|
| I-01 | The schema contains exactly the intended tables and enums | `tests/db/schema.test.ts` — `information_schema` / `pg_type` queries | 30 public tables in the asserted order; `opportunity_status` (7 values), `evidence_status` (5), `membership_role` (4) match the specification | VERIFIED (local) |
| I-02 | Money cannot be stored inconsistently | Database tests inserting negative, inverted (min > max) and >10^15 amounts, and amounts without a currency | Every case raised SQLSTATE `23514`; a valid amount with `NGN` stored exactly | VERIFIED (local) |
| I-03 | Geography reference data is correct and minimal | `npm run db:seed` twice; `select count(*)` | 4 currencies, 2 countries (NG, GB), 41 regions, 0 cities after both runs; `NG-FC` present as `federal_capital_territory` | VERIFIED (local) |
| I-04 | An automated actor cannot verify or publish an opportunity | Insert of `opportunity_status_history` with `to_status = 'verified'`, `actor_type = 'automation'` | SQLSTATE `23514` | VERIFIED (local) |
| I-05 | Publication requires human-accepted source evidence | `update opportunities set status = 'published'` on a draft with no accepted source; then repeat after inserting an accepted source | First attempt `23514` ("cannot be published without accepted source evidence"); second succeeded and the row reads `published` | VERIFIED (local) |
| I-06 | Audit and workflow history are append-only | `update`/`delete` on `audit_events`; repository call with `metadata.password` | SQLSTATE `55000` for both mutations; metadata screening returned `BAD_REQUEST` | VERIFIED (local) |
| I-07 | Eligibility criteria cannot carry a mismatched payload | Insert `criterion_type = 'country'` with `country_code` and `applicant_type_slug` set | SQLSTATE `23514`; repository replacement with three valid criteria returned them in `sort_order` | VERIFIED (local) |
| I-08 | Document metadata never leaks storage paths | Repository projection for a document with `storage_key = 'private/plan.pdf'` | Returned keys exclude `storageKey`; after soft delete the list is empty; two-owner insert rejected with `23514` | VERIFIED (local) |
| I-09 | Applications are unique per owner and opportunity, and record history | Repository create + transition; duplicate create; create without owner | Duplicate `23505`, missing owner `23514`, history has 2 rows (draft, submitted) and `submitted_at` set | VERIFIED (local) |
| I-10 | Repository behaviour is exercised against a real database | `npm run test:db` | 6 files, 73 tests passed: constraints 8, migrations 7, readiness 8, repositories 26, schema 21, transactions 3 | VERIFIED (local) |
| I-11 | The migration applies to an existing database, not only an empty one | `npm run db:migrate` on the local `caravan_dev` database that already had `0000_foundation` applied | Before: `PENDING`, 1/2 applied. After: `UP_TO_DATE`, 2/2 applied | VERIFIED (local) |
| I-12 | Seeding is idempotent and never creates domain records | Two consecutive `npm run db:seed` runs; counts of countries, regions, categories, users | Counts unchanged (2/41/11); `users` count `0` | VERIFIED (local) |
| I-13 | The public platform still builds, serves and passes its suites | `npm run verify`; `npm run test:e2e` | Prettier, ESLint, `tsc` clean; 138 unit/API tests; production build succeeded; 41 Playwright tests passed | VERIFIED (local) |

### Defects found and fixed during this stage

| ID | Defect | Evidence | Fix |
|---|---|---|---|
| I-D1 | `administrative_regions.kind` was `varchar(24)`, too short for `federal_capital_territory` (25 characters), so seeding the FCT failed | `npm run db:seed` → `PostgresError 22001: value too long for type character varying(24)` | Widened to `varchar(32)` in the schema and in the generated migration before any commit; the local database was altered in place |
| I-D2 | Trigger-raised messages were hidden behind Drizzle's `Failed query` wrapper, so a test asserted the wrong string | Vitest failure showing the wrapper message only | Assertions now read `error.cause.message`; the SQLSTATE check is unchanged |
| I-D3 | `cities` was missing from the test truncate list, so a city created by the repository suite leaked into the schema suite | `expected 1 to be +0` on `select count(*) from cities` | Added `cities` to the truncate list in both files |

### Deviations from the P04 roadmap text

| Item | Roadmap said | What was built | Reason |
|---|---|---|---|
| Down migration | "Migrations apply cleanly … and roll back" | Forward-only migration; rollback is restore-from-backup | `drizzle-kit` generates forward-only SQL. A hand-written down script would be untested against real data; the project rule is forward-only (AGENTS.md). Recorded as a deliberate deviation |
| Commerce tables | `plans`, `plan_prices`, `subscriptions`, `entitlements`, `payments`, `payment_events` | Not created | No approved prices or provider contract; P13/P14 own them. Creating them now would encode unapproved pricing |
| Notification and consent tables | `notifications`, `notification_preferences`, `consent_records`, `retention_policies` | Not created | P12/P17 own them; no delivery channel or retention policy is approved |
| Session tables | `sessions` | Not created | Auth.js owns session storage in P05; its adapter shape depends on the provider decision |

### Not verified by this stage

| Item | Why | Status |
|---|---|---|
| Pushing the branch to `origin` | `git push` still returns `403` for `epejuwon-sketch/Caravan`; the credential lacks Contents: write and OAuth scopes | BLOCKED |
| Any deployed database | No managed PostgreSQL exists; only local PostgreSQL 17.12 | BLOCKED |
| Tenant isolation end to end | No authentication, so no request can be attributed to a user | NOT_IMPLEMENTED (P05) |
| Admin opportunity management, verification UI | No admin surface exists; transitions are repository calls only | NOT_IMPLEMENTED (P06) |
| File upload, storage, malware scanning | `documents` stores metadata only | NOT_IMPLEMENTED (P11) |
| Row-level security | Not enabled; authorisation is application-layer and unbuilt | NOT_IMPLEMENTED (P17) |

## J. P05 authentication and authorisation evidence (branch `p05-auth-security`, 2026-12-03)

Baseline for this stage: P04 commit `ac4f264`. Migration `0002_auth_security` adds
`auth_credentials`, `auth_sessions` and `auth_tokens`; the schema now holds 33 tables.

| ID | Claim | Method | Observed result | Status |
|---|---|---|---|---|
| J-01 | The auth migration applies to an existing database and the schema inventory matches | `npm run db:migrate`; `tests/db/schema.test.ts`; `tests/db/migrations.test.ts` | `0002_auth_security` applied; 33 tables asserted in order; 7 migrations recorded | VERIFIED (local) |
| J-02 | Passwords are stored as Argon2id hashes and never in plain text | `tests/db/auth.test.ts` registration case | `password_hash` matches `^\$argon2id\$`; no column holds the raw password; the API response contains no hash | VERIFIED (local) |
| J-03 | Verification and reset tokens are single-use and stored only as digests | Database tests: replay a consumed token, reuse an expired token, inspect `token_hash` | Replay returns `invalid_token`; stored value is 64 hex characters (SHA-256); raw token never appears in a row | VERIFIED (local) |
| J-04 | Registration and reset refuse to run without an email transport | `tests/api/auth-routes.test.ts` with `AUTH_EMAIL_TRANSPORT=none`; manual `POST /api/auth/register` against a production build | `503 NOT_CONFIGURED` with no user row created | VERIFIED (local) |
| J-05 | Five failed attempts lock the account for 15 minutes | `tests/db/auth.test.ts` lockout case | `locked_until` set after the fifth failure; the correct password is then rejected with `invalid_credentials` | VERIFIED (local) |
| J-06 | Sign-out and password reset revoke live sessions | Database tests calling `endSession` and `resetPassword`, then resolving the old session | Old session resolves to `null`; `revoked_reason` is `logout` / `password_reset` | VERIFIED (local) |
| J-07 | Idle sessions expire | Database test with a session `last_seen_at` older than the idle limit | Session resolves to `null` and is marked `idle_timeout` | VERIFIED (local) |
| J-08 | Unverified and suspended accounts cannot sign in | Database tests and the browser test for an unverified account | `email_not_verified` and `account_unavailable` respectively; the login page shows "not verified yet" and never reaches `/account` | VERIFIED (local) |
| J-09 | Organisation roles follow the matrix and cannot be escalated | `tests/unit/auth-policy.test.ts`; `tests/db/auth.test.ts` role cases | A member cannot grant `administrator`; only an owner may; the last owner cannot be removed (`409`); ownership transfer demotes the previous owner | VERIFIED (local) |
| J-10 | Cross-account document and application reads are refused | Database tests with two users and one organisation | Foreign document and application reads return `null` (route maps to `404`); an organisation member with `viewer` role cannot read documents | VERIFIED (local) |
| J-11 | Account routes fail closed and validate input | `tests/api/auth-routes.test.ts` | No session → `401 UNAUTHORIZED`; wrong content type → `415`; oversized body → `413`; invalid payload → `400`; unconfigured → `503`; no response echoes a password or token | VERIFIED (local) |
| J-12 | The complete suite passes | `npm run test:unit`; `npm run test:db` | 19 unit/API files, 167 tests passed; 7 database files, 101 tests passed | VERIFIED (local) |
| J-13 | Lint, types and production build are clean | `npm run lint`; `npx tsc --noEmit`; `npm run build` | 0 ESLint errors; `tsc` clean; build succeeded with the auth routes in the route list | VERIFIED (local) |
| J-14 | The public site and its browser suite still pass | `npm run test:e2e` (production build, port 3100) | 41 tests passed, including the updated assertion that `/api/auth/session` issues no user and `/api/account` returns `401` | VERIFIED (local) |
| J-15 | The account journey works in a real browser | `npm run test:e2e:auth` (production build, `NODE_ENV=development`, test database, outbox) | 7 tests passed: register → verify → sign in → `/account` → sign out; wrong password message; unverified account message; protected redirect with `next`; password reveal; labels | VERIFIED (local) |
| J-16 | The full journey is not verified against a deployed environment | No hosting exists | — | BLOCKED |
| J-17 | Real email delivery is not verified | No provider is integrated | — | NOT_IMPLEMENTED |

### Defects found and fixed during this stage

| ID | Defect | Evidence | Fix |
|---|---|---|---|
| J-D1 | `registerFailedLogin` passed a JavaScript `Date` into a `sql` template, which postgres.js rejects | `tests/db/auth.test.ts` → `ERR_INVALID_ARG_TYPE` | Pass an ISO string with an explicit `::timestamptz` cast |
| J-D2 | Health, readiness and route modules imported the Auth.js runtime eagerly, which pulls `next/server` into Vitest and broke the unit project | Unit run failed to resolve `next/server` | `src/modules/auth/readiness.ts` holds the config checks; `handlers.ts` and `actor.ts` import the runtime lazily |
| J-D3 | The login form treated `result.ok` as success, but Auth.js answers a rejected credentials sign-in with HTTP 200 plus an `error` field, so a wrong password navigated to `/account` | Browser test: wrong password reached `/login?next=/account` instead of showing a message | Success now requires the absence of `result.error`; the error code drives the message |
| J-D4 | With neither `AUTH_URL` nor `AUTH_TRUST_HOST` set, Auth.js throws `UntrustedHost` and `/api/auth/session` returned 500 | `next start` + `curl /api/auth/session` → 500 with `[auth][error] UntrustedHost` | Documented in `docs/AUTHENTICATION.md` and `.env.example`; local and E2E environments set `AUTH_TRUST_HOST=true` |
| J-D5 | The development server's HMR socket is blocked in this environment, so client hydration never completes and the auth pages are inert | Playwright probe: no `__reactFiber` on the DOM, `self.__next_f` empty, `ws://…/_next/hmr` handshake failure | The auth browser suite serves a production build; a hydration wait was added to the spec; forms use `method="post"` so a pre-hydration submit cannot put a password in the URL |
| J-D6 | The schema and migration tests asserted the pre-auth table list | `tests/db/schema.test.ts`, `tests/db/migrations.test.ts` | Expected table lists updated to include the three auth tables |
| J-D7 | `exactOptionalPropertyTypes` rejected `string \| undefined` props passed to the shared `TextField` | `tsc --noEmit` | Optional props declared as optional in `src/components/auth/field.tsx` |

### Deliberate deviations

| Item | Plan | What was built | Reason |
|---|---|---|---|
| Session storage | Auth.js database adapter sessions | JWT cookie plus a server-side `auth_sessions` row resolved per request | Keeps revocation without an adapter migration path; the row is the authority, so the trade-off is one query per authenticated request |
| Email delivery | Provider integration | Outbox transport only | No provider contract, credentials or verified sender domain exist; P17 owns delivery |
| Social login / MFA | Mentioned as future work | Absent | Not needed for the first private surfaces and would widen the attack surface before review |

### Not verified by this stage

| Item | Why | Status |
|---|---|---|
| Pushing the branch to `origin` | Earlier stages recorded `403` for `epejuwon-sketch/Caravan`; the credential situation is unchanged | BLOCKED |
| Any deployed account journey | No hosting, no managed database | BLOCKED |
| Real email delivery | No provider | NOT_IMPLEMENTED |
| Row-level security in PostgreSQL | Application-layer checks only | NOT_IMPLEMENTED (P17) |
| Penetration test and Argon2id parameter review | No external review has taken place | NOT_IMPLEMENTED |

## K. P05-1 session-derived actor and repository read-path enforcement (branch `p05-auth-security`, 2026-12-03)

P05-1 audits the gap between "the route checks the session" and "the repository
checks the caller". Before this stage every private repository read took a bare
id, so a future route, job or service could read another account's rows without
touching an authorisation function. The fix is an `AccessContext` parameter on
every private read and write, enforced inside the repository.

| ID | Claim | Method | Observed result | Status |
|---|---|---|---|---|
| K-01 | Auth.js uses the intended provider and the database session table exists | Read `src/modules/auth/config.ts`, `service.ts`; `tests/db/schema.test.ts` | Credentials provider calling `authenticateWithPassword`; `auth_sessions`, `auth_credentials`, `auth_tokens` present in the 33-table inventory | VERIFIED (local) |
| K-02 | The JWT references a database-backed session and revocation is checked server-side | Read `src/modules/auth/types.ts`, `actor.ts`; `tests/db/auth.test.ts` session cases | JWT carries only a session id; `resolveActor` rejects `revoked_at`, absolute expiry, idle expiry, suspended and unverified accounts on every request | VERIFIED (local) |
| K-03 | `getActor()` derives identity exclusively from the verified session | Read `src/modules/auth/actor.ts` | `getActor()` takes no parameters and reads only `getServerSession()`; `resolveActor` builds the actor from the session row | VERIFIED (local) |
| K-04 | No client-supplied id can override the actor | Read every `src/app/api/**` handler and `src/modules/accounts/service.ts`; `tests/db/isolation.test.ts` forged-id cases | Routes call `getActor()` with no arguments; the service takes an `Actor` and filters by `actor.userId`; `listDocumentMetadataForUser(db, actorA, userB.id)` and `createDocumentMetadata` for another owner both return `NOT_FOUND` | VERIFIED (local) |
| K-05 | Every private repository read requires an access context | `grep` of `src/modules/database/repositories/*.ts`; full inventory in `docs/AUTHORISATION.md` §3 | 32 private functions take `AccessContext`; 8 public/reference functions do not need one and are listed with the reason | VERIFIED (local) |
| K-06 | Cross-account document reads are refused in both directions | `tests/db/isolation.test.ts` (PostgreSQL) | A reads A's document, B reads B's; A→B and B→A both `NOT_FOUND` at the repository, the service and the route (`404`) | VERIFIED (local) |
| K-07 | Cross-account application reads are refused in both directions | `tests/db/isolation.test.ts` | `listApplicationsForUser`, `listApplicationHistory` and `listAccountApplications` return only the caller's rows; foreign history is `NOT_FOUND` | VERIFIED (local) |
| K-08 | Neither account can modify or delete the other's records | `tests/db/isolation.test.ts` | `softDeleteDocument` on a foreign id is refused and `deleted_at` stays null; a foreign status transition is refused and the row stays `draft`; recording another user as the transition actor is refused | VERIFIED (local) |
| K-09 | Forged user ids and record ids do not bypass checks | `tests/db/isolation.test.ts` | Forged user id in a list call → `NOT_FOUND`; foreign record id → `NOT_FOUND`; a random UUID behaves the same as a foreign id | VERIFIED (local) |
| K-10 | Unauthenticated access is rejected at every private route | `tests/db/isolation.test.ts` "request layer" | `/api/account`, `/api/account/documents`, `/api/account/applications` and `/api/account/documents/[id]` return `401 UNAUTHORIZED` with a null actor | VERIFIED (local) |
| K-11 | Organisation data is membership-scoped at the repository layer | `tests/db/isolation.test.ts` "organisations" | A non-member gets `NOT_FOUND` for organisation documents, membership list, organisation record and an organisation document by id; a member cannot read another member's membership row | VERIFIED (local) |
| K-12 | A signed-in user cannot enumerate accounts or read audit trails | `tests/db/isolation.test.ts` "profiles and identity" | `findUserByEmail`, `createUser` and `listAuditEventsForEntity` with an actor context return `NOT_FOUND` | VERIFIED (local) |
| K-13 | Unpublished opportunities are private | `tests/db/isolation.test.ts` "unpublished opportunities" | Draft `findOpportunityById`, `listCriteria` and `listSources` return `NOT_FOUND` for a user and succeed for an internal context | VERIFIED (local) |
| K-14 | A system context cannot be produced from a request | `tests/db/isolation.test.ts` "system context" | `requireSystemContext(actor, …)` throws; system contexts are constructed only by server code with a closed purpose list | VERIFIED (local) |
| K-15 | The full suite still passes after the change | `npm run test:db`, `npm run test:unit`, `npm run test:e2e`, `npm run test:e2e:auth` | 8 database files / 125 tests; 19 unit files / 167 tests; 41 public browser tests; 7 auth browser tests | VERIFIED (local) |
| K-16 | A deployed environment enforces the same rules | No hosting exists | — | BLOCKED |
| K-17 | PostgreSQL row-level security | Not implemented; application-layer enforcement only | — | NOT_IMPLEMENTED |

### Defects found and fixed during P05-1

| ID | Defect | Evidence | Fix |
|---|---|---|---|
| K-D1 | Every private repository read accepted a bare id, so protection depended entirely on the caller | `grep` of the pre-change repositories: `listDocumentMetadataForUser(db, userId)`, `listApplicationsForUser(db, userId)`, `findApplicantProfileByUserId(db, userId)`, `listMemberships(db, orgId)` and others | Each takes an `AccessContext` and enforces ownership or membership itself |
| K-D2 | `softDeleteDocument(db, documentId)` deleted any document by id | Read of `documents.ts` before the change; no ownership clause in the `where` | Loads the row, requires owner or `application:modify`, then deletes |
| K-D3 | `findOpportunityById` and `findOpportunityBySlug` returned drafts and unpublished records to anyone | Read of `opportunities.ts`; no status filter | A user actor sees only `published`; internal contexts see any status |
| K-D4 | `findActiveMembership(db, orgId, userId)` returned any member's row to any caller | Read of `memberships.ts` | Returns another user's row only to an internal context; a user asking about someone else gets `undefined` |
| K-D5 | `createOrganisation` produced an organisation with no membership, so the row was unreachable through every read path | Read of `organisations.ts`; `listOrganisationsForUser` joins memberships | Creation now inserts the caller's owner membership in the same transaction |
| K-D6 | `transitionApplicationStatus` accepted an `actorUserId` unrelated to the caller | Read of `applications.ts` | The recorded actor must match the context; a system context cannot record a user actor |
| K-D7 | `docs/AUTHENTICATION.md` listed permissions that do not exist (`organisation:manage_settings`, `document:view`, …) and marked `application:modify` available to `member` | Comparison with `src/modules/authz/permissions.ts` | Table corrected to the implemented matrix |

### Residual gaps accepted at this stage

| Item | Why | Status |
|---|---|---|
| `createProvider` and `createCity` have no context | Reference-data writes, unreachable from routes, used by tests only | NOT_IMPLEMENTED (P06) |
| No PostgreSQL row-level security | Repository-layer enforcement only | NOT_IMPLEMENTED (P17) |
| `admin_console` contexts are constructed in code, not granted to a person | No admin role exists yet | BLOCKED (P15) |

## L. P06 opportunity registry, provider registry and source provenance (branch `p06-opportunity-registry`, 2026-12-03)

Baseline for this stage: P05 commit `f82514e`. Two forward-only migrations were generated:
`0003_lumpy_tusk` creates `provider_sources`, `opportunity_beneficiary_types` and `opportunity_evidence`;
`0004_salty_changeling` creates `opportunity_required_documents` with its foreign keys and index. The
schema now holds 37 tables across 5 recorded migrations. `opportunity_sources` and
`opportunity_source_checks` already existed from P04; P06 adds the repository and service paths that use
them.

| ID | Claim | Method | Observed result | Status |
|---|---|---|---|---|
| L-01 | A curated opportunity can be created, edited and driven through the full lifecycle | `tests/db/opportunity-registry.test.ts` | 12/12 passing: create, update, publish and terminal states, with history rows per transition | TESTED |
| L-02 | Illegal transitions are rejected by the repository and by the database | `tests/db/opportunity-registry.test.ts`, `tests/unit/opportunity-registry.test.ts`; read of `ALLOWED_TRANSITIONS` in `opportunities.ts` | Skipped stages and moves out of terminal states raise `CONFLICT` with "Cannot move an opportunity from X to Y"; the transition function requires a system context whose purpose is `admin_console`, and the P04 publication trigger still refuses `published` without accepted evidence | TESTED |
| L-03 | Funding providers are a first-class registry: normalised names, duplicate detection that never merges, archive with a timestamp | `tests/db/provider-registry.test.ts` | 10/10 passing: stored normalised name must match the official name, duplicate candidates are returned without merging, archiving sets a timestamp, provider source references are recorded once per URL, credential-like audit metadata is refused, every read and write requires an internal context. Slug uniqueness is a schema index (`funding_providers_slug_unique_idx`); no test asserts it directly | TESTED |
| L-04 | Every opportunity claim can cite a stored source with publisher, reliability, retrieval time and last-checked time | `tests/db/provenance.test.ts` | 13/13 passing: source proposed → accepted/rejected, reviewer recorded, `last_checked_at` and `retrieved_at` persisted | TESTED |
| L-05 | Source acceptance requires a reviewer and evidence content | `tests/db/provenance.test.ts` | Accepting with no reviewer or with empty evidence fails the database checks `opportunity_evidence_acceptance_requires_reviewer` and `opportunity_evidence_has_content` | TESTED |
| L-06 | The public catalogue exposes published, non-expired records only, with search and filters that never invent records | `tests/db/public-catalogue.test.ts` | 8/8 passing: unpublished, withdrawn and expired records are absent; LIKE wildcards are escaped; closing-date filter uses `>=` | TESTED |
| L-07 | The catalogue renders a published record end to end in a production build | Manual run: seeded one fixture into the throwaway test database, `next build`, `next start` on port 3101, then browsed `/opportunities?category=grants` and `/opportunities/verify-climate-grant` | Listing card shows funder, amount range, availability; detail page shows key facts, required documents, application links, evidence with check date and "CARAVAN is not the funder". Fixture removed afterwards and the test database truncated; it held zero opportunities at the end of the stage | VERIFIED (local, synthetic fixture) |
| L-08 | Unknown slugs return a real 404 and filters round-trip through the URL | `tests/e2e/public.spec.ts` | 5 opportunity tests passing in the full 43-test Playwright run against the production build | VERIFIED (local) |
| L-09 | Nothing in the public catalogue is rendered from an unverified record | `tests/db/public-catalogue.test.ts`; read of `findPublishedOpportunityBySlug` and `src/modules/opportunities/availability.ts` | The detail query filters `status = published` and returns `undefined` otherwise, which the page turns into `notFound()`. Closed records stay reachable as an archive but are labelled `closed`, never `open for applications` | TESTED |
| L-10 | The whole repository still passes its checks | `npm run verify` (format, lint, typecheck, unit, db, api, build) plus `npx playwright test` | 187/187 vitest tests, 43/43 Playwright tests, build compiled | VERIFIED (local) |

### Deliberate deviations at this stage

| Roadmap said | What was built | Reason |
|---|---|---|
| Admin opportunity CRUD API under `/api/admin/opportunities` | Repository and service layer only; no route, no admin UI | No admin role or `admin_console` grant exists (blocked on P15). Adding an unauthenticated admin route would be worse than adding none |
| Public `GET /api/opportunities/:slug` | Server-rendered public pages that read the repository directly | The pages are the public surface; a JSON endpoint would be a second, unaudited exposure path. P09 adds the API when the search contract exists |
| Transition guard triggers "where missing" | No new triggers; the P04 publication trigger already covers the gate | The state machine is enforced in the service layer plus the existing publication trigger; duplicating it in a second trigger adds a failure mode without adding protection |
| Admin browser test (draft → blocked publish → publish) | Browser tests cover the public surface; the publish gate is exercised at database and repository level | There is no admin surface to drive |

### Not verified by this stage

| Item | Why | Status |
|---|---|---|
| Pushing the branch to `origin` | `git push` still returns `403` for `epejuwon-sketch/Caravan`; the credential lacks Contents: write | BLOCKED |
| Any deployed database | No managed PostgreSQL exists; verification used local PostgreSQL 17.12 | BLOCKED |
| Admin opportunity management and verification UI | No admin surface; transitions are service calls only | NOT_IMPLEMENTED (P15) |
| Discovery, crawling, dedupe, staleness re-checks | Out of scope for P06; provenance records exist, ingestion does not | NOT_IMPLEMENTED (P07/P08) |
| Full-text search ranking | The catalogue uses `ILIKE` over title, summary and provider name | NOT_IMPLEMENTED (P09) |

## M. P06-1 security and regression audit (branch `p06-opportunity-registry`, 2026-12-03)

Scope: an evidence-first review of the Prompt 06 registry to answer one question — can the
opportunity registry, its evidence and its reviewer record be driven or read from outside the
process boundary, and does the suite still pass? Baseline for the stage was commit `a010527`
on top of `f82514e`. No feature was added; five defects were found and fixed, each with a probe
in `tests/db/security-audit.test.ts`.

| ID | Claim | Method | Observed result | Status |
|---|---|---|---|---|
| M-01 | The three failures present at the start of the stage were test defects, not product defects | Reading the failing assertions, then re-running | (a) reviewer fixtures used unverified accounts while acceptance now requires a verified email — fixed with `makeReviewer()` in `tests/db/registry-helpers.ts`; (b) an unknown provider id was asserted as Postgres `23503` while the repository returns typed `NOT_FOUND`; (c) the health test read `process.env.NODE_ENV` directly instead of the validating env module, so it saw `development`. All three corrected; suite green | FIXED |
| M-02 | A source can only be accepted by a real, active account with a verified email | `requireEligibleReviewer` in `src/modules/database/repositories/evidence.ts`; `tests/db/security-audit.test.ts` | Unknown id, deleted account and suspended account return `NOT_FOUND`; an unverified email returns `BAD_REQUEST`. The check runs inside the accepting transaction, so a rejection writes nothing | TESTED |
| M-03 | A request body cannot forge an internal context | `systemContext()`/`isSystemContext()` in `src/modules/auth/access.ts`; probe in `security-audit.test.ts` | `SystemContext` now carries a `Symbol.for("caravan.system-context")` brand that JSON cannot represent. A JSON round-trip of `{kind:"system",purpose:"admin_console"}` is refused with `NOT_FOUND` | TESTED |
| M-04 | Purpose separation holds: a background job cannot accept or reject a source | `requireSystemContext(context, ["admin_console"])` in `acceptSource`/`rejectSource`; probe | A `background_job` context is refused with `NOT_FOUND`. Creating drafts still accepts both purposes | TESTED |
| M-05 | Evidence rows are internal at every status, including `published` | `listSources`, `listSourceChecks`, `listEvidenceClaims` now call `requireEvidenceAccess` (internal contexts only); the public read uses `PublishedOpportunitySource` (`url`, `title`, `sourceType`, `lastCheckedAt`) | An actor, signed in or not, receives `NOT_FOUND` for all three; the public detail page still renders accepted sources with their check date, because it never calls these functions | TESTED |
| M-06 | A retired funder cannot take new listings, and its archive timestamp is stable | `requireActiveProvider` in `createOpportunity`; `updateProvider` in `providers.ts`; `security-audit.test.ts`, `provider-registry.test.ts` | Archiving a provider makes `createOpportunity` return `CONFLICT`; reactivation clears `archived_at`; archiving twice keeps the first timestamp (`coalesce(archived_at, now())`) | TESTED |
| M-07 | The public record exposes no operator identity | Reading `opportunities` schema and `findPublishedOpportunityBySlug` | The table has no user-id column at all; reviewer identity lives only in `opportunity_sources.reviewer_user_id`, `opportunity_evidence` and `opportunity_status_history`, none of which the public query selects | VERIFIED (read of code and schema) |
| M-08 | The public detail cannot show an unpublished record | `findPublishedOpportunityBySlug` filters `status = 'published'`; the P04 trigger requires `published_at` for that status | Unpublished slugs return `undefined` and the page calls `notFound()`. The query does not repeat the `published_at IS NOT NULL` predicate; the trigger is the guarantee, recorded as an observation, not a defect | VERIFIED (read of code and schema) |
| M-09 | A database failure is never rendered as "no opportunities" | Reading `loadCatalogue` in `src/app/opportunities/page.tsx` | A failed read returns `failed: true` and the page renders a "catalogue is temporarily unavailable — nothing has been substituted" callout instead of the empty state | VERIFIED (read of code; observed live, see M-15) |
| M-10 | Document metadata never carries storage keys into a projection | `src/modules/database/repositories/documents.ts` | The public and owner projections list columns explicitly and omit `storage_key`, `storage_provider`; uploads and scanning still do not exist (P11) | VERIFIED (read of code) |
| M-11 | Rate limiting is honest about its limits | `src/lib/rate-limit.ts`, `src/proxy.ts`, route usage | The limiter is in-memory and per process, keyed by caller with an optional global ceiling, and is wired only to the contact route. Its own comments require a shared store before multi-instance deployment. It is not presented as protecting auth or search yet | VERIFIED (read of code) |
| M-12 | The session cookie and password storage are sound | `src/modules/auth/index.ts`, `password.ts`, `store.ts`; grep for cookie writes | No application code writes cookies; the session cookie is set by Auth.js (httpOnly by default). Sessions are server rows with idle and absolute expiry and revocation; passwords are argon2id (`m=19456,t=2,p=1`). No 2FA, no password-breach check | VERIFIED (read of code) |
| M-13 | No payment can be charged in this build | `src/modules/config/payments.ts`; env | No Paystack or Flutterwave keys are present, so the status is `NOT_CONFIGURED`; `PaymentSafetyError` and `BILLING_LIVE_ENABLED` gate live mode. No charge-capable route exists | VERIFIED (read of code and env) |
| M-14 | The whole suite is green after the fixes | `npx prettier --check`, `npx eslint .`, `npx tsc --noEmit`, `npx vitest run --project unit`, `--project db`, `npx next build`, `npx playwright test` | 187/187 unit (20 files), 183/183 db (13 files, 15 of them new probes), typecheck, lint, format and build clean; 43/43 Playwright against the production build | VERIFIED (local) |
| M-15 | A stale local database fails closed, and the failure is visible | Observed during M-14: the first Playwright run failed 4 catalogue tests with "catalogue query failed" | `caravan_dev` had 33 of 37 tables — the two P06 migrations had never been applied there. The page showed the unavailable callout, not an empty catalogue. `npm run db:migrate` applied 2 migrations (5/5, `UP_TO_DATE`), after which 43/43 passed | VERIFIED (local, after migrate) |
| M-16 | Nothing was deployed or pushed during this stage | `git status`, `git log` | Working tree holds the remediation edits; no commit, push or deployment was made from this stage | VERIFIED |

### Defects fixed at P06-1

| ID | Defect | Severity before fix | Fix |
|---|---|---|---|
| D-1 | `acceptSource`/`rejectSource` recorded any UUID as the human reviewer, including a nonexistent, suspended or never-verified account | High | `requireEligibleReviewer` (M-02) |
| D-2 | Evidence, including the reviewer's id and note, was readable by any signed-in actor once the opportunity was published | High | Internal-only access (M-05) |
| D-3 | A system context was forgeable: `{kind:"system"}` in a JSON body satisfied `isSystemContext` | High (latent — no route accepts a context yet) | Runtime symbol brand (M-03) |
| D-4 | New opportunities could be attributed to an archived funding provider | Medium | `requireActiveProvider` (M-06) |
| D-5 | Reactivating a provider left a stale `archived_at`; archiving twice rewrote the archive timestamp | Low | Clear on reactivation; `coalesce` on repeat archive (M-06) |

### Findings recorded, not fixed at P06-1

| ID | Finding | Why it is deferred | Milestone |
|---|---|---|---|
| N-1 | The rate limiter is process-local and wired only to the contact route | Needs a shared store and deployment topology decisions; wiring it to auth before then would give false assurance | P17 |
| N-2 | No admin route, admin role or `admin_console` grant exists, so the registry is reachable only from code | Requires the admin console and RBAC stage; an unauthenticated admin route would be worse than none | P15 |
| N-3 | Discovery provenance is recorded but not produced: nothing crawls, ingests or deduplicates | Out of P06 scope | P07 |
| N-4 | The lifecycle vocabulary is `draft/pending_review/verified/published/expired/archived`; the brief's `DISCOVERED → UNDER_REVIEW → VERIFIED → PUBLISHED → EXPIRED/WITHDRAWN` maps onto it except `withdrawn`, which does not exist | Adding a state is a schema and workflow change, not an audit fix | P08 |
| N-5 | `last_checked_at` is stored but nothing re-checks sources, so it can only age | Needs a scheduler and a fetch policy | P08 |
| N-6 | No upload endpoint, MIME allow-list, size limit or malware scanning exists; documents are metadata only | P11 | P11 |
| N-7 | `/status` publishes the readiness report, including which environment variable is missing and the configured provider names, without credentials | Deliberate operational transparency from P03; contains no secret values. Decide at P17 whether details stay public | P17 |
| N-8 | The catalogue falls back to an empty result set when the database read fails, which a monitoring system could misread as "no data" | The page shows an explicit unavailable callout (M-09); alerting should key on the log event `Opportunity catalogue query failed` | P18 |
| N-9 | Audit events are written after the domain transaction commits, so a crash in between leaves a mutation without its `audit_events` row. The affected rows carry their own actor (`reviewer_user_id`, `opportunity_status_history.actor_user_id`), so the trail is reconstructable, and every service function follows this pattern today | Fixing it means passing a transaction into `recordAuditEvent` at nine call sites; do it as one change, not piecemeal | P17 |

## N. P07 discovery, ingestion and provenance (branch `p07-discovery-ingestion`, 2026-12-03)

Baseline: `462928a` (`p06-1-security-audit`). All commands were run in this workspace against the
local development database (`caravan_dev`, 7 migrations) and the test database (`caravan_test`).
No command contacted a funder, a payment provider or any external service: the pipeline tests inject
a fetcher.

| ID | Claim | Method | Observed result | Status |
|---|---|---|---|---|
| N-01 | The discovery schema applies cleanly and the database is current | `npm run db:migrate`; `npm run db:status` | `applied 7 / expected 7`, `state UP_TO_DATE` | VERIFIED |
| N-02 | The schema matches the declared table inventory | `npm run test:db -- tests/db/schema.test.ts tests/db/migrations.test.ts` | table list includes the six `discovery_*` tables; migration suite re-applies 0001–0006 in a temporary database | TESTED |
| N-03 | One candidate row per source and canonical URL, with provenance | `tests/db/discovery.test.ts` › "keeps one candidate row per source and canonical URL"; "creates drafts with a pending source and unaccepted claims" | 2 candidates for 2 pages, 1 after a re-run; each has URL, hash, method and run id | TESTED |
| N-04 | SSRF protection rejects private, loopback, link-local and metadata targets | `tests/unit/discovery-retrieval.test.ts` | 12 address classes blocked; credentials, non-default port, plain http and look-alike domains refused; redirect to `169.254.169.254` refused before the second request | TESTED |
| N-05 | Redirects are re-validated and bounded; retries are bounded | same file | redirect to a non-allow-listed host refused; `maxRedirects` exceeded raises `too_many_redirects`; 503 retried once, 404 not retried | TESTED |
| N-06 | Feed, HTML and XML readers behave deterministically and safely | `tests/unit/discovery-parsers.test.ts` | RSS/Atom/JSON Feed/sitemap parsed; relative links resolved; CDATA and summaries handled; `script`/`style` excluded; XXE not expanded; unclosed and multi-root documents rejected | TESTED |
| N-07 | Extraction never guesses an unstated or ambiguous value | `tests/unit/discovery-extraction.test.ts` | mixed-currency award `ambiguous`; `03/04/2026` `ambiguous`; unlabelled year `not_stated`; script-only deadline `not_stated` | TESTED |
| N-08 | Page text cannot act as an instruction | same file › "prompt-injection resistance" | `suspiciousInstruction = true`, warning recorded, title and deadline unchanged | TESTED |
| N-09 | Curated CSV/JSON import reuses the draft path and reports bad rows | `tests/unit/discovery-import.test.ts`; `tests/db/discovery.test.ts` › "curated import" | quoted CSV and JSON parsed; invalid row fails alone, run `partial`; imported draft has a pending source and `curated_import` method; second import creates no draft | TESTED |
| N-10 | The change log records drift and is append-only | `tests/db/discovery.test.ts` › "records a changed source…"; `tests/db/discovery-security.test.ts` › "keeps the change log append-only" | one change row with `deadline.value` previous/current; `UPDATE` and `DELETE` rejected with SQLSTATE 55000 | TESTED |
| N-11 | Duplicate assessment flags but never merges | `tests/unit/discovery-normalisation.test.ts` › "duplicate assessment"; `tests/db/discovery.test.ts` › "does not create a second draft…" | canonical URL and provider+title exact matches; near-title `possible`/`strong`; provider-only `related`; 2 exact matches queued `pending_review`; opportunity count unchanged | TESTED |
| N-12 | The discovery context cannot verify, publish, accept evidence or update records | `tests/db/discovery-security.test.ts` › "discovery authorisation boundary" | 8 denials (accept source, verify/publish, update draft, update provider, read evidence, record source check, resolve match, assert provider verification) all `NOT_FOUND`/`FORBIDDEN`; the admin path still succeeds | TESTED |
| N-13 | One live run per source; abandoned runs are reaped | `tests/db/discovery-security.test.ts` › "run coordination" | second `startRun` raises `CONFLICT`; a stale running run is marked `failed` with a time-limit summary | TESTED |
| N-14 | The partner adapter interface exists and registers nothing | `src/modules/discovery/connectors/adapter.ts`; `npx tsc --noEmit` | interface, descriptor and registry compile; `adapterRegistry.list()` is empty | IMPLEMENTED |
| N-15 | Nothing is published by discovery | `tests/db/discovery-security.test.ts` › "never publishes a discovery draft" | draft `status = draft`, `published_at` null, `findPublishedOpportunityBySlug` undefined | TESTED |
| N-16 | The full suites still pass | `npm run test:unit`; `npm run test:db`; `npm run test:e2e` | 284 unit, 214 database, 43 browser tests pass | TESTED |
| N-17 | Type, lint and formatting gates are clean | `npm run typecheck`; `npm run lint`; `npm run format:check`; `npm run build` | all exit 0; production build succeeds | VERIFIED |
| N-18 | Discovery is off by default and refuses to run | `src/modules/discovery/services/discovery-service.ts` (`assertCanRun`); `scripts/discovery-run.ts` | without `DISCOVERY_ENABLED`/`DISCOVERY_ALLOW_NETWORK` the CLI prints `DISABLED` and exits 1 | IMPLEMENTED |
| N-19 | No live funder page has ever been fetched | `grep` for `fetch(` in `src/modules/discovery`; test suite design | the only HTTP client is `createNodeHttpClient`, and every test injects a fake fetcher or transport | VERIFIED |

### Findings deferred from P07

| ID | Finding | Why it is deferred | Milestone |
|---|---|---|---|
| O-1 | No reviewer or admin screen for candidates, matches or runs | Needs the verification workflow and admin console; building a throwaway UI now would be rework | P08, P15 |
| O-2 | No hosted scheduler; `--due` must be called by a platform cron | Requires a deployment target and job credentials | P18 |
| O-3 | `withdrawn` still does not exist as an opportunity state | Schema and workflow change, not a discovery fix | P08 |
| O-4 | Source drift is recorded but does not demote a published record | Needs the staleness policy and re-check job | P08 |
| O-5 | No partner adapter, and no partner agreement to justify one | Blocked on B-08 | P08+ |
| O-6 | Pages that render opportunities only in JavaScript produce no candidate | A headless browser would add a large, unverifiable dependency; the limitation is recorded per run | P08+ |
| O-7 | Candidate matching is bounded to 1,000 opportunities and 5,000 source URLs per run | Correct for the current catalogue size; needs a blocking key before the catalogue is large | P09 |
| O-8 | A curated import trusts the reviewer's row for the amount and deadline | The row still carries the official URL and the draft is unverified; the reviewer accepts the claim explicitly | P08 |

## O. P08 human verification, review workflow and lifecycle control (branch `p08-human-verification`, 2026-12-03)

Baseline: `b018817` (`p07-discovery-ingestion`). Commands were run in this workspace against the
local development database (`caravan_dev`, 11 migrations) and the test database. No command
contacted a funder, a payment provider or any external service. Every fixture is synthetic.

| ID | Claim | Method | Observed result | Status |
|---|---|---|---|---|
| O-01 | The review schema applies cleanly and the database is current | `npm run db:migrate`; `npm run db:status` | `state UP_TO_DATE`, `applied 11 / expected 11` | VERIFIED |
| O-02 | Enum values were added without rewriting the enum | `drizzle/0007_enum_extensions.sql`; `tests/db/schema.test.ts` | `opportunity_status` = draft, pending_review, verified, published, suspended, withdrawn, rejected, expired, archived; `evidence_status` = pending, accepted, rejected, inconclusive, requires_recheck, superseded, stale, unreachable | TESTED |
| O-03 | The review tables exist with the declared columns | `tests/db/schema.test.ts`; `tests/db/migrations.test.ts` | table inventory now lists 54 tables including the eleven review tables; the migration suite re-applies 0001–0010 in a temporary database | TESTED |
| O-04 | Review history is append-only in the database | `tests/db/review-authorisation.test.ts` › "keeps reviewer events append-only"; `tests/db/review-evidence.test.ts` › "keeps evidence decisions append-only" | `UPDATE` on `reviewer_events` and `evidence_decisions` raises a trigger error; the six review triggers were created by `0008_human_verification.sql` | TESTED |
| O-05 | A reviewer grant is required before any review read or write | `tests/db/review-authorisation.test.ts` › "denies the queue to an account with no grant"; "denies an action the reviewer was not granted" | both return `FORBIDDEN` | TESTED |
| O-06 | Suspension and revocation take effect without a new sign-in | same file › "suspends a reviewer immediately, including an existing session"; "revokes authority and every active permission together" | queue call before suspension succeeds, after suspension returns `FORBIDDEN`; revocation sets `status = revoked` and closes every active permission row | TESTED |
| O-07 | Only a verified operator can grant authority, and only once | same file › "refuses a grant from an operator without a verified email"; "refuses a second grant while the reviewer is active" | `FORBIDDEN` for the unverified operator; `CONFLICT` for the duplicate grant; no `reviewer.granted` audit row in the refused case | TESTED |
| O-08 | A bare link cannot be accepted as evidence | `tests/db/review-evidence.test.ts` › "refuses to accept a bare link as evidence" | `BAD_REQUEST` | TESTED |
| O-09 | Accepting and rejecting a claim records the decision and the reason | same file › "accepts a claim that carries source text…"; "rejects a claim and records why" | evidence status becomes `accepted`/`rejected`; one `evidence_decisions` row each; `evidence.accept` audit event | TESTED |
| O-10 | Contradictory accepted claims raise a conflict and block verification | same file › "detects contradictory claims and blocks verification until resolved" | 1 conflict created; `verifyOpportunity` returns `CONFLICT`; after resolution the conflict list is empty and `opportunity.conflict_resolved` is audited | TESTED |
| O-11 | Two claims that agree do not raise a conflict | same file › "does not flag two sources that say the same thing" | `created = 0` | TESTED |
| O-12 | A confirmed duplicate is archived, not deleted, and cannot be published | same file › "merges the duplicate draft into the canonical record without deleting it" | duplicate draft `status = archived`, `merged_into_opportunity_id` set, candidate `status = duplicate`; a second resolution returns `CONFLICT` | TESTED |
| O-13 | A "not duplicate" decision leaves both records intact | same file › "keeps two records separate when they are not duplicates" | candidate stays `new`; `merged_into_opportunity_id` null | TESTED |
| O-14 | Confirming a duplicate without a canonical record is refused | same file › "refuses a confirmed duplicate with no canonical record" | `BAD_REQUEST` | TESTED |
| O-15 | A complete checklist backed by accepted claims verifies the record | `tests/db/review-lifecycle.test.ts` › "verifies a record when every checklist item cites accepted evidence" | status `verified`; one `opportunity_verifications` row; `opportunity.verified` audit; history row present | TESTED |
| O-16 | Incomplete, waived, pending and stale checklists are refused | same file › four refusal tests | each returns `BAD_REQUEST` or `CONFLICT` with a stated problem | TESTED |
| O-17 | Verification and publication are separate permissions | same file › "separates verification from publication" | a reviewer with the default grant is refused `FORBIDDEN` on publish | TESTED |
| O-18 | Publication sets `published_at` and is audited | same file › "publishes a verified record and records the audit event" | status `published`, `published_at` non-null, `opportunity.published` audit event | TESTED |
| O-19 | Publication is refused when the last successful source check is older than 60 days | same file › "refuses to publish a record whose source check is overdue" | `CONFLICT` | TESTED |
| O-20 | Withdrawal hides a published record and preserves its history | same file › "withdraws a published record and removes it from the public catalogue" | status `withdrawn`, `published_at` retained, `findPublishedOpportunityBySlug` returns undefined, `opportunity.withdrawn` audited | TESTED |
| O-21 | A material source change suspends a published record once | same file › "suspends a published record when its deadline changes materially" | status `suspended`; one `material_change` task; deadline claim `requires_recheck`; a second sweep assesses 0 and creates 0 | TESTED |
| O-22 | A presentational change does nothing | same file › "does not open work for a presentational change" | `material = 0`, `tasksCreated = 0`, record stays `published` | TESTED |
| O-23 | A failed source check never moves the successful check time | same file › "does not move the successful check time when a check fails"; "opens a recheck task for an unreachable source…" | `last_checked_at` unchanged after a `changed` outcome; an `unreachable` outcome sets the source status, opens one task, and leaves the opportunity `published` | TESTED |
| O-24 | The queue filters by category, assignment and free text | same file › "lists pending evidence and supports category and assignment filters" | pending claim appears; category filter returns only that category; unassigned and assigned-reviewer filters both find the record | TESTED |
| O-25 | Change classification and checklist rules are unit-tested | `tests/unit/review-policy.test.ts` | 18 tests: material vs presentational fields, unknown field conservatism, every checklist refusal path, freshness thresholds | TESTED |
| O-26 | The review area is gated and excluded from indexing | `npx playwright test tests/e2e/review.spec.ts` | 4 tests pass: signed-out redirect with `next`, detail-page redirect, unknown subject type 404, `/review` absent from `sitemap.xml` | TESTED |
| O-27 | The production build includes the review routes | `npm run build` | route list contains `ƒ /review` and `ƒ /review/[subjectType]/[id]` | VERIFIED |
| O-28 | The full suites still pass | `npm run test:unit`; `npm run test:db`; `npx playwright test tests/e2e/review.spec.ts` | 302 unit, 251 database, 4 new browser tests pass (47 browser tests total when the rest of the e2e suite is run) | TESTED |
| O-29 | Type, lint and format gates are clean | `npm run typecheck`; `npm run lint`; `npm run format:check` | all exit 0 | VERIFIED |
| O-30 | No auto-publish path exists | `grep` for `verified`/`published` transitions; `transitionOpportunityStatus` guard | `verified` and `published` are refused unless `actorType = "user"`; no service, job or script calls them without an `Actor` | VERIFIED |

### Findings deferred from P08

| ID | Finding | Why it is deferred | Milestone |
|---|---|---|---|
| P-1 | The sweeps have no scheduler | Needs a deployment target and job credentials | P18 |
| P-2 | No email when review work is waiting | Needs a transactional email provider | P12 |
| P-3 | Reviewer provisioning is a CLI, not a console | The admin console does not exist; a CLI with an audit trail is safer than a half-built screen | P15 |
| P-4 | Publication is a single-person decision | A second approver is a product and staffing decision, not a code gap | P21 |
| P-5 | The review screen is functional, not designed | Frontend consolidation and responsive verification belong to the designated frontend stage | P19 |
| P-6 | `expired` is a state with no scheduled job | The public catalogue already hides closed records; the job needs a scheduler | P18 |
| P-7 | No bulk review tools | Deliberate: bulk approval is the behaviour this stage exists to prevent | Not planned |

## P. P09/P10 opportunity intelligence, search and eligibility (branch `feat/caravan-foundation`, 2026-12-03)

Baseline for this section: `786a48a`. Every command below was executed in this
session against the local PostgreSQL 17 test database; no live payment or
external network call was made.

| ID | Claim | Command / evidence | Observation | Status |
|---|---|---|---|---|
| Q-1 | The schema inventory still matches the migration output after two new migrations | `npm run test:db -- tests/db/migrations.test.ts tests/db/schema.test.ts` | 28 tests pass; the expected table lists were regenerated in alphabetical order to match `information_schema` ordering | TESTED |
| Q-2 | Search returns only `published` records and excludes drafts | `tests/db/search.test.ts` › "returns only published records" | 2 published returned, 1 draft excluded | TESTED |
| Q-3 | Keyword matching filters as well as ranks | same file › "ranks an exact title match first…", "matches on funder name", "treats a SQL metacharacter query as text…", "treats LIKE wildcards in the query as literal characters" | exact title ranks first with `titleExact`; funder-name query matches via provider; a `'; drop table …` query returns 0 and the table survives; a `%` query returns 0 | TESTED |
| Q-4 | Category, instrument, country, applicant-type, closing-date and amount filters each narrow the set | same file › filter tests | each filter returns the expected single record; `facets.instruments` reports `[{ value: "loan", count: 1 }]` | TESTED |
| Q-5 | Pagination metadata is internally consistent and past-the-end pages are safe | same file › "paginates with explicit metadata", "returns an empty page past the end without error" | `pageCount`, `hasNext`, `hasPrevious` correct; page 9 returns `items: []`, `total: 2` | TESTED |
| Q-6 | The public catalogue can filter by financial instrument | same file › "filters the public catalogue by financial instrument" | `getCatalogue({ financialInstrument: "loan" })` returns one record | TESTED |
| Q-7 | Eligibility rules are deterministic and cover all four outcomes | `tests/unit/assessment-rules.test.ts` | 16 tests: eligible, ineligible, insufficient information, potentially eligible, exclusion inversion, preference-vs-mandatory precedence, stable hashing | TESTED |
| Q-8 | Search query validation rejects unknown categories and oversized pages | `tests/api/v1.test.ts` › search validation | HTTP 400 for `category=bribes` and `pageSize=1000` | TESTED |
| Q-9 | A profile is versioned and every version keeps an immutable snapshot | `tests/db/eligibility.test.ts` › "increments the version and keeps the previous snapshot" | version 2 after the second save; version 1 snapshot still reports the old country | TESTED |
| Q-10 | A field cannot be marked confirmed without a value | same file › "refuses a confirmed field with no value" | rejected with "confirmed but has no value" | TESTED |
| Q-11 | Profiles are scoped to the owner | same file › "does not expose one user's profile to another" | stranger reads `null` | TESTED |
| Q-12 | An organisation profile requires membership, and a viewer cannot write | same file › "refuses an organisation profile for a non-member", "allows an owner … refuses a viewer" | non-member receives `NOT_FOUND`; viewer receives a permission refusal | TESTED |
| Q-13 | Assessments persist one row per criterion with an explanation and an input hash | same file › "records an eligible outcome with a per-criterion explanation" | 2 criteria, `counts.satisfied = 2`, `inputHash` is 64 hex characters | TESTED |
| Q-14 | Identical inputs deduplicate to one stored assessment | same file › "is reproducible" | same `id` and `inputHash`; one row listed | TESTED |
| Q-15 | A historical profile version can be assessed separately | same file › "creates a new assessment for an older profile version" | version 1 → `ineligible`, version 2 → `eligible`, two distinct rows | TESTED |
| Q-16 | An unpublished opportunity cannot be assessed | same file › "refuses an unpublished opportunity" | `NOT_FOUND` | TESTED |
| Q-17 | An assessment is not readable by another user | same file › "does not expose an assessment to another user" | `getAssessment` refuses; `listAssessments` returns `[]` | TESTED |
| Q-18 | Unauthenticated v1 requests are refused before the database is touched | `tests/api/v1.test.ts` › authorisation boundary | 401 `UNAUTHORIZED`; the injected database getter is never called | TESTED |
| Q-19 | Cross-site writes are refused | same file › "refuses a cross-site write" | `origin: https://evil.example.com` with `host: localhost` → 403 | TESTED |
| Q-20 | An invalid assessment payload is rejected before any database work | same file › "rejects an invalid assessment payload" | 400 `BAD_REQUEST` | TESTED |
| Q-21 | The Nigerian source seed is https-only, Nigeria-scoped and unique | `tests/db/nigeria-sources.test.ts` | 10 sources, all `https://`, distinct slugs | TESTED |
| Q-22 | Seeded sources are inert: `paused` and `reliability: unknown` | same file › "registers every source as paused, never active" | every row `status = paused`, `reliability = unknown`, `countryCode = NG` | TESTED |
| Q-23 | Re-running the seed changes nothing and preserves operator edits | same file › "is idempotent…" | second run registers 0, skips 10; row count unchanged | TESTED |
| Q-24 | A non-system caller cannot seed sources | same file › "refuses a non-system caller" | refusal before any insert | TESTED |
| Q-25 | The whole suite passes together | `npm run test` | 51 files, 626 tests pass | TESTED |
| Q-26 | Type, lint and format gates are clean | `npx tsc --noEmit`; `npm run lint`; `npm run format` | all exit 0 | VERIFIED |
| Q-27 | The production build includes the v1 API | `npm run build` | `ƒ /api/v1/{assessments,assessments/[id],opportunities,opportunities/[slug],profiles,reference,review/opportunities/[id]/inspection}` | VERIFIED |

### Defects found and fixed during this stage

| ID | Defect | Evidence | Fix |
|---|---|---|---|
| Q-D1 | The keyword parameter was used for ranking only, so `?q=` returned every published record and `total` was wrong | `tests/db/search.test.ts` "treats a SQL metacharacter query…" failed with `expected 2 to be 0` | added an explicit keyword predicate (FTS, title ILIKE, provider ILIKE, trigram) to the filter builder |
| Q-D2 | A `Date` bound into a raw `db.execute` template crashed the driver | `TypeError: The "string" argument must be of type string … Received an instance of Date` | bind `toISOString()` and let PostgreSQL cast |
| Q-D3 | `sql`${col} = any(${array})`` expanded to a tuple, not an array | `Failed query … = any(($1, $2, …))` | replaced with `inArray` |
| Q-D4 | `fieldStates` required every profile field | `TS2740` on a single-key fixture | `z.partialRecord` |

### Not verified at this stage

- No browser test was run for the new instrument filter; visual and responsive
  behaviour is unverified until P19.
- No crawl was executed against the seeded sources; they remain `paused`.
- No funding opportunity was created, verified or published as part of this stage.

## §R — P11 real discovery engine, source governance and provenance (2026-12-03)

Branch `feat/caravan-foundation`. Stage scope: turn the P07 discovery module from
a pipeline that could run into a governed system that records who may be read,
why a publisher is trusted, what was observed and what changed.

### Claims verified at this stage

| ID | Claim | Evidence | Observed result | Status |
|---|---|---|---|---|
| R-1 | A registered source is inert until a reviewer activates it | `tests/db/source-governance.test.ts` › "registers a source as discovered, not active" | `status = discovered`, `activatedAt = null`, `reliabilityGrade = unknown` | TESTED |
| R-2 | A newly registered source is not scheduled | same file › "does not schedule a newly registered source" | `listDueSources` returns `[]` | TESTED |
| R-3 | The lifecycle refuses an illegal jump | same file › "refuses to jump straight from discovered to active" | `CONFLICT`; `canTransition("discovered","active") === false` | TESTED |
| R-4 | Activation requires a terms review and a robots/access review | same file › "refuses activation while terms or robots are unreviewed" | `CONFLICT` with two named blockers | TESTED |
| R-5 | A legitimate activation records reviewer, reason, evidence URL and both statuses | same file › "activates after review and records who decided…" | two `discovery_source_reviews` rows, decision `approve`, audit event `discovery.source.status_changed` | TESTED |
| R-6 | A decision without a substantive reason is refused | same file › "refuses a decision without a real reason" | `BAD_REQUEST` under 10 characters | TESTED |
| R-7 | The discovery automation cannot approve its own source | same file › "refuses a non-administrative context" | refusal for a `discovery` purpose context | TESTED |
| R-8 | A retired source cannot be revived directly | same file › "keeps a retired source retired" | `CONFLICT` | TESTED |
| R-9 | The governance record is append-only | same file › "makes the review record append-only" | `UPDATE` on `discovery_source_reviews` rejected by trigger | TESTED |
| R-10 | Operational failure degrades health without rewriting trust or lifecycle | same file › "degrades after two failures and blocks after five…" | `health` degraded → blocked; `reliabilityGrade` still `unknown`; `status` still `active` | TESTED |
| R-11 | A successful retrieval restores health and clears the error class | same file › "recovers to healthy on a successful retrieval" | `health = healthy`, `consecutiveFailures = 0`, `lastErrorClass = null` | TESTED |
| R-12 | Health reporting states what a human should do next | same file › "reports health with explicit recommendations" | recommendations name terms review, robots review and unassessed reliability | TESTED |
| R-13 | An error class is a token, not a log line | same file › "rejects an error class that is a sentence" | `BAD_REQUEST` | TESTED |
| R-14 | Reliability is never `high` on a domain suffix alone | `tests/unit/source-reliability.test.ts` › "does not award high on the strength of an official domain alone" | grade below `high` | TESTED |
| R-15 | Reliability reaches `high` only with every strong signal | same file › "awards high only when every strong signal is present" | `high` at score ≥ 80 with primary source, official domain, 90%+ retrieval | TESTED |
| R-16 | Observed corrections or broken links prevent a `high` grade | same file › "drops below high when material corrections or broken links are observed" | grade below `high` | TESTED |
| R-17 | A third-party republisher is capped below `high` and says why | same file › "never awards high to a third-party republisher" | limitation names the non-official domain | TESTED |
| R-18 | The grade is explained and inputs are clamped | same file › "explains the grade and clamps out-of-range inputs" | reasons present, score ≤ 100, limitation names the heuristic | TESTED |
| R-19 | The connector registry is unique, versioned and terms-gated | `tests/unit/connector-registry.test.ts` › "exposes a stable, uniquely identified set" | unique ids, semver versions, `termsReviewRequired` on every connector | TESTED |
| R-20 | The six built-in retrieval methods are available and accept default config | same file › "marks the six built-in retrieval methods as available" | rss, atom, json_feed, html, xml, text | TESTED |
| R-21 | A planned connector is refused rather than silently attempted | same file › "refuses a planned connector…" | `json_api` is `planned`; validation fails | TESTED |
| R-22 | Unknown connectors and invalid configuration are refused | same file › "rejects unknown connectors and invalid configuration" | three refusals | TESTED |
| R-23 | Attribution is required by every available connector | same file › "declares an attribution requirement…" | `attributionRequired` true on all available connectors | TESTED |
| R-24 | A run records which connector and version produced it | `tests/db/discovery.test.ts` (existing suite, re-run) | `discovery_runs.connector_id`, `connector_version` populated | TESTED |
| R-25 | The source registry is not readable without a session | `tests/api/v1.test.ts` › "refuses the source registry without a session…" | 401 `UNAUTHORIZED`; injected database getter never called | TESTED |
| R-26 | The instrument filter filters, combines, clears and degrades gracefully in a real browser | `tests/e2e/opportunities-instrument.spec.ts` (8 tests) | grant/loan/equity isolation, URL-driven filter, keyword + instrument, empty state, clear, keyboard, 375px viewport | VERIFIED (Chromium, production build, real database) |
| R-27 | Migrations apply cleanly twice and produce the expected schema | `npx tsx --conditions=react-server scripts/verify-migrations.ts` | 61 tables, 14 migrations, 48 enum types, no invalid foreign keys, second apply is a no-op | VERIFIED |
| R-28 | The whole suite passes together | `npm run test:unit`; `npm run test:db` | unit 351/351 (32 files); db 300/300 (22 files) | TESTED |
| R-29 | Type, lint and format gates are clean | `npx tsc --noEmit`; `npm run lint`; `npx prettier --check` | all exit 0 | VERIFIED |
| R-30 | The production build serves the new governance endpoints | `npm run build` | `/api/v1/sources`, `/api/v1/sources/[id]`, `/api/v1/sources/[id]/health`, `/api/v1/discovery/{executions,executions/[id],duplicates}`, `/api/v1/review/opportunities/[id]/{evidence,changes}` | VERIFIED |

### Defects found and fixed during this stage

| ID | Defect | Evidence | Fix |
|---|---|---|---|
| R-D1 | `listDueSources` bound a raw `Date` into a `sql` template and crashed the driver, so a scheduler that passed `now` could not list due sources | `TypeError: The "string" argument must be of type string … Received an instance of Date` from `tests/db/source-governance.test.ts` | bind `now.toISOString()` and cast to `timestamptz` |
| R-D2 | The source lifecycle allowed registration directly into `active`, so no source was ever reviewed | existing `tests/db/discovery.test.ts` asserted `status = active` after registration | registration now lands in `discovered`; activation goes through `transitionSource` with a recorded decision |
| R-D3 | Health failures rewrote the lifecycle status, which would have stopped a degraded source from ever being retried | design review while writing `recordSourceFailure` | health is a separate column; only a human moves status |
| R-D4 | The audit writer used `actor_type = user` with a null actor for internal contexts, violating `audit_events_user_actor` | `23514` on `audit_events` from the governance test | actor type is derived from the context (`system` when no user is present) |
| R-D5 | Two sibling dynamic segments used different parameter names (`[id]` and `[slug]`) under `opportunities`, which Next.js refuses at boot | `Error: You cannot use different slug names for the same dynamic path ('id' !== 'slug')` | reviewer-scoped evidence and change routes moved under `/api/v1/review/opportunities/[id]/…` |
| R-D6 | A Drizzle snapshot id collision made two migrations share one identity, so `drizzle-kit` could not diff reliably | duplicate snapshot `id` in `meta/0010` and `meta/0011` | regenerated UUIDs and relinked the `prevId` chain |
| R-D7 | The regenerated migration dropped the append-only trigger on the new review table | migration regenerated without the trigger | trigger re-added to `drizzle/0013_source_governance.sql` and asserted by R-9 |

### Not verified at this stage

- No live crawl of a Nigerian source was performed. Every connector path is
  exercised with fixtures; the network is never touched by the test suite.
- `json_api` and `partner_feed` remain `planned`; there is no partner agreement
  and no fixture from a real partner payload.
- Reliability grades are computed from a documented heuristic. No source has
  been graded from real review history yet, because no real review has occurred.
- The governance endpoints are covered by an unauthenticated refusal test only.
  Reviewer-authorised reads are covered at the service layer by the db suite.

---

## Stage P12 — live retrieval pilot and review coverage

Evidence gathered on 2026-12-04 from a development database
(`caravan_dev`), a live fetch of one publisher, and the full automated suites.
Nothing in this section is a production claim: one source was retrieved once,
under human review, into a `draft`.

| ID | Claim | Method | Observed result | Status |
|---|---|---|---|---|
| P12-01 | Every migration in the repository applies to a database that is behind | `npm run db:migrate` | 15 applied, 0 failed, `drizzle/meta/_journal.json` lists 15 entries | VERIFIED |
| P12-02 | The Nigerian source registry can be registered without activating anything | `npm run source:govern -- seed` | 10 sources created (`bank-of-industry`, `development-bank-of-nigeria`, `nirsal`, `tetfund`, `nitda`, `smedan`, `lagos-state-employment-trust-fund`, `nigerian-export-promotion-council`, `bank-of-agriculture`, `african-development-bank-nigeria`), all `paused`, compliance `unknown` | VERIFIED |
| P12-03 | A compliance review writes the finding, the evidence URL, the reviewer and an audit event in one transaction | `npm run source:govern -- review --source lagos-state-employment-trust-fund --terms permitted --robots permitted --evidence https://lsetf.ng/robots.txt` | one `discovery_source_reviews` row, compliance columns updated, `audit_events` row appended | VERIFIED |
| P12-04 | A source cannot be activated while either compliance finding is not `permitted` | `activationBlockers` in `governance/lifecycle.ts`; `source:govern activate` on a `paused` source with `unknown` findings | activation refused, blocker named per finding | TESTED |
| P12-05 | `robots.txt` `Crawl-delay` is parsed and exposed to the caller | `tests/unit/discovery-retrieval.test.ts` › robots tests | `parseRobots` returns `{ rules, crawlDelayMs }`; a directive of `5` yields `5000`; an unreadable value is ignored | TESTED |
| P12-06 | The retrieval client reaches a real publisher over HTTPS | `DISCOVERY_ENABLED=true DISCOVERY_ALLOW_NETWORK=true npm run discovery:run -- --source lagos-state-employment-trust-fund --max-documents 3` | `status: succeeded`, `retrievedCount: 1`, `extractedCount: 1`, `draftCount: 1`, `failedCount: 0` | VERIFIED |
| P12-07 | A live run produces a draft whose stated fields match the publisher's page | `select title, application_url, opportunity_type, financial_instrument … from opportunities` joined to `funding_providers` | `MSME Loan Programme`; provider `Lagos State Employment Trust Fund`; `loan` / `loan`; `https://loans.lsetf.ng/`; `status = draft` | VERIFIED |
| P12-08 | Amounts the page states in several tiers are not silently reduced to one figure | same row: `funding_min_minor`, `funding_max_minor`, `currency_code` all null; page text contains `N50,000 - N500,000`, `=N=500,000`, `=N=250,000` | left empty for a reviewer; recorded as a limitation (P12-L1) | VERIFIED |
| P12-09 | Every extracted claim keeps the document it came from | `opportunity_evidence` rows for the draft | 8 claims (`provider_identity`, `programme_purpose`, `eligible_countries`, `applicant_category`, `application_url`, `financial_instrument`, `geographic_scope`, `application_method`), each `pending`, each citing `https://lsetf.ng/content/msme-loan-programme` with a `sha256` | VERIFIED |
| P12-10 | The reviewer detail page shows provenance, field coverage and evidence age before the evidence list | temporary Playwright run against the pilot draft (see P12-N1) | sections render in order: `SUMMARY`, `ASSIGNMENT`, `PROVENANCE` (`Lagos State Employment Trust Fund (lagos-state-employment-trust-fund) · run 47c3dc99 · manual · connector html v1.0.0`), `FIELD COVERAGE`, `EVIDENCE FRESHNESS`, `SOURCES`, `EVIDENCE` | VERIFIED |
| P12-11 | Field coverage reports what the evidence supports and never asserts a value is true | same render | `Funding organisation not_confirmed — A funder is recorded but no accepted claim supports the name.`; `Funding amount not_provided — No amount is stored for this record.` | VERIFIED |
| P12-12 | The unit and database suites pass together | `npm test` | 55 files, 669 tests passed | VERIFIED |
| P12-13 | The browser suite passes against a seeded fixture database | `npm run e2e:fixtures` then `npx playwright test` with `DATABASE_URL=$TEST_DATABASE_URL` | 55 tests passed | VERIFIED |
| P12-14 | Type, lint and format gates are clean | `npx tsc --noEmit`; `npm run lint`; `npm run format:check` | all exit 0 | VERIFIED |

### Defects found and fixed during this stage

| ID | Defect | Evidence | Fix |
|---|---|---|---|
| P12-D1 | Live retrieval failed on every source with `retrieval / network_error / "The request failed."` | `discovery-run.ts` JSON on the first attempt; `error.code` was `ERR_INVALID_IP_ADDRESS` | the pinned `lookup` answered `(null, address, family)` only; Node ≥ 20 also asks for the whole address list (`all: true`), so the callback shape was invalid. Both shapes are now answered and the error message carries the code (`http-client.ts`) |
| P12-D2 | `npm run discovery:run` crashed on `server-only` because the script lacked the React Server condition | `Error: This module cannot be imported from a Client Component module` | script now runs with `--conditions=react-server`, matching `source:govern` and `e2e:fixtures` |
| P12-D3 | Widening the verification checklist removed `eligible_countries` from the claims that can satisfy `eligibility`, so 12 existing tests and every verification path broke | `npm test`: 12 failed, `eligibility cites a claim of the wrong kind (eligible_countries)` | the new `geography` item shares `eligible_countries`; `eligibility` keeps its original mapping |
| P12-D4 | A never-checked record rendered `Never (— ago)` | reviewer page render of the pilot draft | now reads `Never — a reviewer has not confirmed a source yet` |
| P12-D5 | The browser suite could not pass once fixtures were seeded: the empty-catalogue test asserted `0 verified opportunities` while the instrument test requires three published fixtures | `npx playwright test` with fixtures seeded: 1 failed | the test now asserts the stronger invariant: when the catalogue is non-empty, every listed record must be a labelled `e2e-fixture` |
| P12-D6 | A source that was never active was recorded as `reinstate` rather than `approve` | governance suite after seeding | decision is derived from the previous status |

### Limitations recorded, not fixed

| ID | Limitation | Why it is not a defect |
|---|---|---|
| P12-L1 | A programme that states several amounts (tiers, per-beneficiary caps) produces a draft with no amount | Choosing one figure would be invention. Needs a tier model or a reviewer-entered structure (roadmap P12.3) |
| P12-L2 | Claim text is the retrieved document text, so a reviewer reads site navigation around the sentence that matters | Honest, but poor ergonomics; a sentence window around the match is a later extraction improvement |
| P12-L3 | Automated retrieval does not move `opportunities.last_source_checked_at`; only a reviewer recording a source check or accepting a source does | Deliberate: a machine fetch is evidence, not confirmation. The label now says so |
| P12-L4 | `summary` falls back to body text when a page publishes no meta description, so it can open with navigation | The draft is unpublished and the reviewer sees the full evidence |
| P12-L5 | One source was retrieved once. No scheduler runs, so nothing is polled | Recorded in R-145; scheduling is P18 |

### P12-N1 — how P12-10 and P12-11 were reproduced

The reviewer page needs a session and reviewer authority, so it was checked in a
real browser against the pilot draft:

1. `npm run build`, then serve with `NODE_ENV=development` and the mail outbox
   transport (`AUTH_EMAIL_TRANSPORT=outbox`, `AUTH_MAIL_OUTBOX_DIR=.dev-mail-e2e`).
2. Register and verify a throwaway account through the outbox, then
   `REVIEWER_PROVISIONING_ENABLED=true npm run reviewer:provision -- grant
   --email <account> --operator <account> --reason "…" --base`.
3. Sign in and open `/review/opportunity/cac87cbb-a1f6-4f9b-84ff-2e80ed44d23a`
   (the pilot draft), and read the rendered `main` text.

The throwaway spec and account were removed afterwards; the checks above record
what the page actually rendered. A permanent browser test for this page is still
owed (capability F-08).

## §S — P12.5 applicant readiness, funding statements and next actions (2026-12-03)

Evidence gathered on the development machine against `caravan_test` (database suite) and a
production build (`npm run build`) served for the browser run. No opportunity in this stage is a
real funding record: fixtures are labelled and created inside the test database only.

| ID | Claim | Method | Observed result | Status |
|---|---|---|---|---|
| S-01 | A published readiness template turns a recorded profile into a checklist | `tests/unit/readiness-rules.test.ts`, `tests/db/applicant-readiness.test.ts` | an individual profile with a country, objectives and experience yields `individual-general`; an organisation profile yields `startup-early-stage`; every requirement carries a code, title, status and reason | TESTED |
| S-02 | An applicant with no profile is told to create one instead of being given an empty checklist | `assessReadiness` with an actor who has no profile | rejects with `Create an eligibility profile before checking readiness` | TESTED |
| S-03 | The outcome vocabulary is honest and carries no score | `readinessSummary` | `ready_for_application`, `requires_review`, `needs_information`, `in_progress`, `not_started`; no percentage, rank or probability exists in the module | TESTED |
| S-04 | A claim is recorded only where a claim is allowed, and never upgrades a document that needs checking | db suite: claim `preparation.proposal` (allowed), claim `identity.country` (profile-owned), claim an unknown code | first succeeds and flips the item to `provided`; second is refused with `taken from your profile`; third with `not on your readiness checklist`; a `verificationRequired` document stops at `needs_review` | TESTED |
| S-05 | Next actions come from criteria and readiness, and never invent a deadline | db suite: `buildActionPlan` on a published fixture with a `students`-only criterion, then a second call; then a rolling fixture | one `eligibility` action at `high` priority; the second call returns the same ids (no duplicates); readiness actions carry `dueAt` equal to the fixture's stated close; the rolling fixture yields `dueAt: null` | TESTED |
| S-06 | A page that states several amounts keeps each figure with its own sentence | `tests/unit/discovery-excerpt.test.ts` | "up to NGN 5,000,000 per beneficiary" → `per_beneficiary`; "pool of NGN 250,000,000" → `programme_pool`; both statements keep verbatim wording containing the figure; an unstated award yields an empty statement list and `kind.status = not_stated` | TESTED |
| S-07 | The public detail page shows document requirements and quoted funding statements | `npm run build`; page render path | the opportunity route renders the requirements section per applicant type and the funding statements with their wording; the Apply callout links to `/readiness?opportunity=…` | IMPLEMENTED |
| S-08 | The readiness workspace works in a real browser | `npx playwright test --config playwright.auth.config.ts readiness.spec.ts` | 2 passed: a verified account saves a profile, reloads, sees the checklist with a `prepared` count, marks an item ready (`readiness updated`), and is shown "choose an opportunity to build a plan"; a signed-out visitor is redirected to `/login?next=/readiness` | VERIFIED |
| S-09 | The unit suite passes | `npx vitest run --project unit` | 36 files, 399 tests passed | VERIFIED |
| S-10 | The database suite passes | `npx vitest run --project db` | 23 files, 309 tests passed | VERIFIED |
| S-11 | Type, lint, format and build gates are clean | `npx tsc --noEmit`; `npm run lint`; `npm run format:check`; `npm run build` | all exit 0; `/readiness` is a server-rendered route in the build output | VERIFIED |
| S-12 | Cross-site and unauthenticated writes are refused before the database is reached | `tests/api/readiness.test.ts` | 7 passed: 401 without a session, 400 for a malformed claim or plan, and a foreign `Origin` is rejected | TESTED |

### Defects found and fixed during this stage

| ID | Defect | Evidence | Fix |
|---|---|---|---|
| S-D1 | Saving the profile from `/readiness` failed with "The request could not be completed" | browser run: `role=status` showed the generic failure | the workspace posted to `/api/v1/profiles`, which accepts `PUT`/`PATCH` only; it now sends `PATCH` |
| S-D2 | The claim and action routes could not be tested at the authorisation boundary because they resolved their own dependencies | `tests/api/readiness.test.ts` returned 500 instead of 401 | routes now expose `createReadinessClaimRoute`, `createActionsRoute` and `createActionPlanRoute` factories with injectable actor and database |
| S-D3 | The readiness rule test asserted `satisfied === total`, which fails when a requirement is `not_applicable` | `expected 6 to be 7` | the test now asserts `satisfied === total - notApplicable` |

### Limitations recorded, not fixed

| ID | Limitation | Why it is not a defect |
|---|---|---|
| S-L1 | Applicant documents are described but not uploaded | upload, scanning and storage are a later stage; the checklist never claims a file exists |
| S-L2 | No reviewer queue for readiness claims that need a person | the applicant is told a person must check the document; the queue is P15 work |
| S-L3 | Only two templates are published (`individual-general`, `startup-early-stage`) | other applicant types fall back to the nearest published template rather than inventing requirements |
| S-L4 | The action plan's `dueAt` copies the closing date, so a deadline that already passed produces an overdue action with no warning | date-based urgency is P12.6/P18 work; nothing is invented in the meantime |

---

## §T — Prompt 07: applications, lifecycle and funding management (2026-12-04)

Branch `feat/caravan-foundation`. Stage scope: an application record that an applicant owns, a
lifecycle that separates applicant preparation from reviewer decisions, and the money record that
follows an award. Nothing in this stage contacts a funder, moves money or claims a decision that a
human did not record.

### Claims verified at this stage

| ID | Claim | Evidence | Observed result | Status |
|---|---|---|---|---|
| T-01 | An application can be started on a published opportunity and is born a draft | `tests/db/applications.test.ts` › "creates a draft with history and an audit event" | status `draft`, attempt 1, history entry `→ draft`, audit event `application.created` | TESTED |
| T-02 | A second live application for the same opportunity is refused and names the first | same file › "refuses a second live application for the same opportunity" | `CONFLICT` with `details.applicationId` equal to the first record | TESTED |
| T-03 | An unpublished opportunity cannot be applied to | same file › "refuses an unpublished opportunity" | `CONFLICT` | TESTED |
| T-04 | An opportunity past its closing date cannot be applied to | same file › "refuses an opportunity whose deadline has passed" | `CONFLICT` | TESTED |
| T-05 | Applications are visible only to their owner | same file › "lists only the actor's own applications", "reports another user's application as missing" | stranger lists `[]`; workspace read and reference write return `NOT_FOUND` | TESTED |
| T-06 | Submission is a separate, confirmed act and cannot be reached by a transition | same file › "requires the explicit submit action" | transition to `submitted` → `CONFLICT`; submit records `submittedAt` and the reference; a second submit → `CONFLICT` | TESTED |
| T-07 | An applicant cannot set a reviewer-only status, and a decided record cannot be edited | same file › "refuses reviewer-only statuses", "refuses edits once a decision is terminal" | `CONFLICT` in both cases | TESTED |
| T-08 | Questions and responses are versioned | same file › "stores questions and versions responses" | second save reports `version = first + 1`; workspace shows body and `ready` status | TESTED |
| T-09 | Budget arithmetic is computed, not typed, and the funding request is coherent | same file › "computes budget line totals and refuses mismatched funding requests" | 3 × ₦1,200 → 360,000 minor; amount without currency → `BAD_REQUEST`; totals per contribution | TESTED |
| T-10 | A funder deadline cannot be invented | same file › "keeps a funder deadline honest" | a `funder` task with any other date → `BAD_REQUEST`; the opportunity's own date is accepted | TESTED |
| T-11 | Internal notes stay internal | same file › "keeps internal notes away from the applicant" | applicant write of an internal note → `FORBIDDEN`; applicant list contains only the applicant note | TESTED |
| T-12 | Only a reviewer moves an application after submission | `tests/db/applications-review.test.ts` › "refuses an account without reviewer access" | `FORBIDDEN` from decision, review read and review queue | TESTED |
| T-13 | A reviewer can walk a submitted application to award, and every move is attributed | same file › "walks an application through acknowledgement to award" | five decisions applied; latest history entry has `actorCapability = reviewer` | TESTED |
| T-14 | A reviewer cannot skip lifecycle states | same file › "refuses a decision the lifecycle does not allow" | award straight from `submitted` → `CONFLICT` | TESTED |
| T-15 | Awards are recorded only at offer, start unverified and are reviewed once | same file › "records an award only at offer stage, with evidence", "records, reviews and disburses an award" | early award → `CONFLICT`; award `unverified`; duplicate award → `CONFLICT`; reviewer review sets `reviewed`; second review → `CONFLICT` | TESTED |
| T-16 | Disbursements cannot exceed the award and need evidence to advance | same file › "records, reviews and disburses an award" | 1,500,000 against a 1,000,000 award → `BAD_REQUEST`; advance without a note → `BAD_REQUEST`; confirmed 600,000, planned 400,000, received 0 | TESTED |
| T-17 | Another applicant's award is not readable | same file › "hides another applicant's award" | `NOT_FOUND` | TESTED |
| T-18 | The review queue lists submitted applications | same file › "lists submitted applications in the review queue" | submitted id present; non-reviewer refused | TESTED |
| T-19 | Lifecycle and money rules hold as pure functions | `tests/unit/applications.test.ts` (13 tests) | actor-separated transitions, terminal states, no applicant path to a decision state, decimal parsing, half-away-from-zero rounding, budget and disbursement totals, checklist derivation | TESTED |
| T-20 | Application routes refuse an unauthenticated caller before the database is touched | `tests/api/applications.test.ts` (8 tests) | 401 `UNAUTHORIZED` on list, create, workspace read/patch, review read and queue; cross-site write refused; invalid payload `BAD_REQUEST` | TESTED |
| T-21 | An applicant can start, prepare, submit and re-open their application in a real browser | `tests/e2e-auth/applications.spec.ts` (3 tests), production build, scratch database, fixtures from `npm run e2e:fixtures` | start from the opportunity page → draft → preparing → ready to submit → confirm and record submission → `submitted` with "Recorded as submitted on …", survives reload; list page shows the record; signed-out visit redirects to `/login?next=/applications` | VERIFIED (Chromium) |
| T-22 | The full suites pass together | `npm test`; `npm run test:db` | unit + api 750/750 (63 files); db 330/330 (25 files) | TESTED |
| T-23 | Migrations, type, lint, format and build gates are clean | `npm run db:check`; `npx tsc --noEmit`; `npm run lint`; `npm run format:check`; `npm run build` | 18/18 migrations `UP_TO_DATE`; all gates exit 0; build lists `/applications`, `/applications/[applicationId]` and 12 `/api/v1/applications/**` routes | VERIFIED |

### Defects found and fixed during this stage

| ID | Defect | Evidence | Fix |
|---|---|---|---|
| T-D1 | An illegal lifecycle move would have surfaced as a 500, because `InvalidTransitionError` is not an `AppError` and `jsonError` maps anything else to `INTERNAL` | found by inspection while writing the reviewer tests: the reviewer path calls `assertTransition` directly | `assertTransitionOrConflict` maps the lifecycle error to `CONFLICT` in the applicant, submit and reviewer paths, and T-07/T-14 assert it |
| T-D2 | The submission route had no injectable dependencies, so its authorisation boundary could not be tested without a session | first version of `tests/api/applications.test.ts` reached the real `getActor` | converted to `createSubmitRoute(deps)` like the other application routes |
| T-D3 | The award view's planned total was mistaken for a cumulative figure | test expected `planned = 1,000,000` after one instalment was confirmed | the module's design is per-status; the test now asserts 400,000 planned and 600,000 confirmed |

### Not verified at this stage

- No funder portal is contacted. A submission is only what the applicant says it is, and the UI
  states that CARAVAN cannot see the funder's portal.
- No money moves. Awards and disbursements are records; there is no payment provider call.
- Organisation-owned applications are authorised through membership permissions in the service, but
  no browser test covers an organisation member starting one.
- Document requirements stay `blocked` in the checklist because storage does not exist yet.
- Reviewer screens for applications are API-only; there is no `/review` UI for the application queue.

## §U — Prompt 08: enterprise administration, integrations and governance (2026-12-04, branch `feat/caravan-foundation`)

Scope: give operators a governed administrative surface — application and readiness
review, organisation support and invitations, commercial catalogue operations, an
integration registry that separates recorded state from runtime truth, and audit reading
and export with two independent gates.

### Claims verified at this stage

| ID | Claim | Evidence | Observed result | Status |
|---|---|---|---|---|
| U-01 | Administrative entry requires an active operator grant that covers an administrative area | `tests/db/admin-overview.test.ts` › "refuses an account without an operator grant", "refuses a grant that covers no administrative area" | `FORBIDDEN` in both cases; a `platform.operate` grant sees only its own permission in `permissions` | TESTED |
| U-02 | Administrative counts are stored-row counts, not estimates | same file › "counts stored rows rather than estimating" | 3 users and 1 organisation after seeding exactly that; opportunity and claim counts 0 | TESTED |
| U-03 | Support staff see organisations without member personal data | same file › "returns membership counts without member personal data" | returned keys are exactly `id`, `legalName`, `displayName`, `typeName`, `countryCode`, `status`, `activeMembers`, `createdAt`; `activeMembers = 1` | TESTED |
| U-04 | Data-governance facts require `data.governance` and report zero documents while uploads are disabled | same file › "requires data.governance", "reports zero documents while uploads are disabled" | `FORBIDDEN` without the permission; `documents = 0` | TESTED |
| U-05 | An organisation's audit trail is readable by owner and administrator only, and a foreign organisation is `NOT_FOUND` | `tests/db/audit-read.test.ts` › "refuses a plain member and hides another organisation" | member `FORBIDDEN`; outsider `NOT_FOUND` | TESTED |
| U-06 | Audit metadata is minimised before it leaves the server | same file › "shows the organisation's own events with metadata minimised" | `metadata.email = "[redacted]"`, `metadata.field` preserved | TESTED |
| U-07 | Organisation audit export is CSV and does not leak metadata | same file › "exports the organisation trail as CSV" | body contains `organisation.profile_updated` and not the seeded email address | TESTED |
| U-08 | The platform trail needs `audit.read`, and export needs `data.export` as well | same file › "requires audit.read", "returns events across organisations", "requires data.export in addition to audit.read for an export" | `FORBIDDEN` without `audit.read`; `FORBIDDEN` with only `audit.read` on export; export filename `caravan-audit-platform.csv` | TESTED |
| U-09 | Audit query parsing rejects malformed filters instead of ignoring them | `tests/unit/audit-filters.test.ts` (7 tests) | unknown `result`, limit outside 1–100, half a cursor and an over-long search each throw `BAD_REQUEST` | TESTED |
| U-10 | A readiness claim is reviewed once, with a reason, and never rewrites the applicant's status | `tests/db/readiness-review.test.ts` (6 tests) | short note → `BAD_REQUEST`; second decision → `CONFLICT`; `status` stays `provided`; decision and note stored | TESTED |
| U-11 | Nobody reviews their own readiness claim | same file › "refuses a reviewer who is the applicant" | `FORBIDDEN` | TESTED |
| U-12 | The pending queue excludes decided claims, and the decision is audited | same file › "records the decision once…", "audits the decision" | pending list 0, all-claims list 1, one `readiness.claim_decided` event with the claim id | TESTED |
| U-13 | A saved integration is pending verification, never connected | `tests/db/integration-registry.test.ts` › "saves non-secret configuration as pending verification, never connected" | recorded status `PENDING_VERIFICATION`; effective status `PENDING_VERIFICATION` with "No connection test has passed" | TESTED |
| U-14 | A provider becomes connected only after a passing test, and a failure is recorded as degraded with a category | same file › "promotes to connected only after a passing test", "records a rejection as degraded with an error category" | `CONNECTED` after `ok`; `DEGRADED` with category `unauthorized` after 401 | TESTED |
| U-15 | A connected provider whose credential disappears is downgraded | same file › "downgrades a connected provider when the credential disappears" | effective status `DEGRADED` with a note naming the missing variable | TESTED |
| U-16 | Production use is approved explicitly after a passed test and the approval is recorded | same file › "approves production use after a passed test and records it" | approval recorded with reason; audit event written | TESTED |
| U-17 | An expired or revoked invitation cannot be accepted | `tests/db/organisation-invitations.test.ts` (9 tests) | expired token `NOT_FOUND`; rotated token: first token `NOT_FOUND`, second accepted | TESTED |
| U-18 | Administrative API routes refuse an unauthenticated caller before the database is touched, and refuse a cross-site write | `tests/api/admin.test.ts` (6 tests) | 401 `UNAUTHORIZED` on audit, integration test, readiness decision and organisation list; cross-site integration test 403 `FORBIDDEN`; short note 400 `BAD_REQUEST` | TESTED |
| U-19 | New tables and migrations are present and the schema inventory matches | `tests/db/schema.test.ts`, `tests/db/migrations.test.ts` | 88 public tables including `integration_records` and `organisation_invitations`; 25 migrations applied to the test database by the suite; `npm run db:check` reports 2 migrations not yet applied to the local development database (`0023`, `0024`) | TESTED |
| U-20 | The full suites, typecheck, lint, formatting and production build pass together | `npx vitest run --project unit`; `--project db`; `npx tsc --noEmit`; `npm run lint`; `npm run format:check`; `npm run build` | unit + API 471/471 (46 files); db 409/409 (34 files); all gates exit 0; build lists `/admin/**`, `/organisation/**` and `/api/v1/admin/**` routes | VERIFIED (local production build) |

### Defects found and fixed during this stage

| ID | Defect | Evidence | Fix |
|---|---|---|---|
| U-D1 | The integration registry could store `CONNECTED` without a successful test, because the check constraint was missing from the applied migration | `integration_records` insert failed with `PostgresError: new row violates check constraint` after the constraint was added to the schema | migration `drizzle/0024_regular_miss_america.sql` re-adds `integration_records_connected_requires_success`; U-13/U-14 now pass |
| U-D2 | Integration tests read a stale memoised environment, so a deleted key still looked present | U-15 failed until the cache was reset; `getEnvReport()` memoises per process | tests call `resetEnvCache()` after mutating `process.env`; the exported test-only reset is documented in `src/modules/config/env.ts` |
| U-D3 | The schema inventory test would have silently accepted a missing table | `tests/db/schema.test.ts` expected 86 tables after two were added | inventory updated to 88; the test compares the full sorted list |
| U-D4 | Readiness decisions could be attempted twice | design review of `recordReadinessClaimDecision` | the update is conditional on `decision is null`; a second attempt is `CONFLICT` (U-10) |

### Not verified at this stage

- No browser test exercises `/admin/**` or `/organisation/**`; the pages are covered by
  build and authorisation tests only.
- No MFA, no read-access auditing, no retention job, no scheduled connection test.
- Integration tests reach no provider: `FetchLike` is injected in tests and the live
  path calls the provider only when an operator triggers it with keys present.
- The commercial catalogue is seeded with proposals; nothing is on sale and no charge is
  possible.
| U-21 | A TOTP code is accepted once per step and refused outside the drift window | `tests/unit/totp.test.ts` (6 tests) | current step accepted; same step again refused; ±1 step accepted; ±2 steps refused; malformed secret rejected | TESTED |
| U-22 | MFA enrolment, confirmation, verification and disable follow the documented rules | `tests/db/mfa.test.ts` (8 tests) | unconfirmed enrolment cannot verify; recovery code works once; disable requires a valid code; events audited | TESTED |
| U-23 | A shared rate-limit store counts across instances and prunes expired buckets | `tests/db/rate-limit-postgres.test.ts` (4 tests) | counters increment per digest; separate buckets independent; expired buckets pruned; reachability reported | TESTED |
| U-24 | Sensitive buckets fail closed when the store is unreachable, and configuration defaults are safe | `tests/unit/rate-limit-policies.test.ts` | sensitive bucket returns `degraded` with `allowed: false`; default backend `memory`, default fail mode `closed` | TESTED |
| U-25 | A retention run in dry-run mode records one run and deletes nothing | `tests/db/retention.test.ts` (6 tests) | dry run records `mode = dry_run`; counts per category; executing deletes only eligible rows | TESTED |
| U-26 | Readiness reports the security subsystems with explicit states and never blocks on optional ones | `tests/unit/health.test.ts`, `tests/e2e/security.spec.ts` | `rateLimit.backend = memory`, `shared = false`, `failMode = closed`; `mfa.configured = false`; `scheduler.state = NOT_CONFIGURED`; `blocking` excludes all three | VERIFIED (unit + browser) |
| U-27 | The security page and MFA API refuse a signed-out or cross-site caller | `tests/e2e/security.spec.ts` (6 tests) | `/account/security` → `/login?next=/account/security`; `GET /api/v1/account/mfa` → 401 `UNAUTHORIZED`; cross-site POST → 401/403 | VERIFIED (local production build) |
| U-28 | Schema, migrations and the local database agree | `tests/db/schema.test.ts`, `tests/db/migrations.test.ts`, `npm run db:status` | 93 public tables; 26 migrations applied; `UP_TO_DATE`; `npm run db:check` clean | VERIFIED |
| U-29 | The full suites, typecheck, lint, formatting and production build pass together | `--project unit`; `--project db`; `npx playwright test`; `npm run test:e2e:auth`; `npx tsc --noEmit`; `npm run lint`; `npm run format:check`; `npm run build` | unit + API 486/486 (49 files); db 427/427 (37 files); browser 61 passed; authenticated browser 12 passed; all gates exit 0; build lists `/account/security` and `/api/v1/account/mfa*` | VERIFIED (local production build) |

| ID | Defect | Evidence | Fix |
|----|--------|----------|-----|
| U-D5 | The retention test asserted one run row against a table that was not truncated, so the second run in a session failed | `expected [ … ] to have a length of 1 but got 6` | `beforeEach` clears `retention_runs` as well as the truncate registry |
| U-D6 | The rate-limit store test used a raw `execute()` whose result type has no `rows`, breaking `tsc` | `Property 'rows' does not exist on type 'never'` | the assertion uses the typed `getSqlClient()` template |
| U-D7 | The authenticated browser suite exhausted the 5-per-hour register limit because every scenario shared one caller bucket | page showed "Too many attempts. Try again later." on the ninth scenario | `tests/e2e-auth/helpers.ts` sets a per-account `x-forwarded-for`, so each scenario gets its own bucket; no production limit was changed |
| U-D8 | `totp.ts` failed typecheck on possibly-undefined array reads | `TS2532: Object is possibly 'undefined'` at lines 65–70 | explicit guards on the step slice |

## §V — Prompt 11: global source registry, AI review intelligence and end-to-end pilot (2026-12-04, branch `feat/caravan-foundation`)

Evidence gathered on 2026-12-04/05 against the local development database
(`caravan_dev`), live fetches of two publishers, and the full automated suites.
The AI layer is exercised with an injected analyser in tests and is **not**
configured with a live key, so no model call is claimed here.

| ID | Claim | Method | Observed result | Status |
|---|---|---|---|---|
| V-01 | The source registry can hold more than the Nigerian seed without activating anything | `select country_code, status, count(*) from discovery_sources` | 41 rows: 30 `discovered`, 9 `paused`, 2 `active`; NG 10, GB 4, US 4, CA/AU/NZ 2 each, and 1 each for AE, BR, CL, IN, JP, KR, MX, SA, SG; 8 multi-country/global entries | VERIFIED |
| V-02 | Migration `0026` adds the AI audit tables and every migration applies | `npm run db:status`; `tests/db/migrations.test.ts`; `tests/db/schema.test.ts` | `UP_TO_DATE`, 27 applied of 27 expected; 95 public tables including `ai_invocations` and `ai_suggestions` | VERIFIED |
| V-03 | An AI claim without a verbatim quote in the retrieved document is discarded, not softened | `tests/unit/intelligence-gemini.test.ts`; `verifyClaims` in `gemini/analyse.ts` | dropped reasons `no_quote`, `quote_not_in_source`, `empty_value`; only located quotes survive | TESTED |
| V-04 | A model suggestion never publishes an opportunity | `src/modules/intelligence/service.ts` | the call writes `ai_invocations` / `ai_suggestions` and returns them to a reviewer; no opportunity row is created on any path | IMPLEMENTED (code read, no live model call) |
| V-05 | A run that throws is recorded as `failed` with its reason instead of staying `running` | live pilot: `Failed query: insert into "opportunities" …` | run row `status = failed`, `error_summary = The run stopped unexpectedly: …`, counts preserved (3 retrieved / 3 extracted / 0 drafts) | VERIFIED |
| V-06 | A run left `running` by a killed process is reclaimed by the next run of that source | `tests/db/discovery.test.ts` › "reclaims a run abandoned by a dead process…" | abandoned run marked `failed` with `Run abandoned: …`, `finishedAt` set; the new run starts `running` | TESTED |
| V-07 | A second run is refused while a fresh one is active | `tests/db/discovery.test.ts` › "refuses a second run while a fresh one is active" | `CONFLICT` | TESTED |
| V-08 | A listing page's own link, fragments and skip links are not treated as opportunity documents | `tests/unit/discovery-connectors.test.ts` (14 tests) | skip-link (`#main-content`), fragment-only and self-referencing URLs excluded; only detail paths accepted | TESTED |
| V-09 | A date outside a plausible range is rejected rather than stored | `tests/unit/discovery-normalisation.test.ts` (37 tests) | year `1016` and similar are `invalid`, not `found` | TESTED |
| V-10 | The labelled date is read from the text that follows the label | `tests/unit/discovery-normalisation.test.ts` › "labelled dates"; live fetch of the CEF page | page text `Opening date : 8 March 2017 … Closing date : 31 March 2035` yields `closes = 2035-03-31`, `opens = 2017-03-08` (was `closes = 2017-03-08`) | VERIFIED |
| V-11 | A generated slug always satisfies `opportunities_slug_format` | live insert that previously raised `23514`; `tests/unit/discovery-normalisation.test.ts` › "never leaves a double hyphen…" | `…blef-gov--9ebe784d` (double hyphen) no longer produced; the 5-document pilot run completes | VERIFIED |
| V-12 | The page title wins over a cookie-banner heading | live fetch of `find-government-grants…/connect-fund-1`; `extractOpportunity` | `title = "Connect Fund - GOV-UK Find a grant"` instead of `"Cookies on Find a grant"` | VERIFIED |
| V-13 | The full end-to-end pilot runs against a real publisher without an operator in the loop | `runSource` for `find-a-grant-uk`, `maxDocuments 5` | `succeeded`; 5 retrieved, 5 extracted, 3 drafts, 0 failed | VERIFIED |
| V-14 | Both suites, typecheck, lint and formatting pass together | `npx vitest run --project unit`; `--project db`; `npx tsc --noEmit`; `npm run lint`; `npm run format:check` | unit + API 509/509 (50 files); db 435/435 (38 files); all gates exit 0 | VERIFIED |

### Defects found and fixed during this stage

| ID | Defect | Evidence | Fix |
|---|---|---|---|
| V-D1 | A run whose insert threw stayed `running` forever, so the source could never be run again | `discovery_runs` row with `status = running`, `finished_at` null, no error after a crashed pilot | `runSource` wraps the document loop and records `failed` with the error message before rethrowing |
| V-D2 | An orphaned `running` row from a killed process blocked its source permanently | pilot run started before the fix stayed `running`; the next `startRun` returned `CONFLICT` | `startRun` reclaims runs whose `coalesce(started_at, created_at)` is older than 30 minutes, inside the same transaction that claims the source row (V-06) |
| V-D3 | Every opportunity whose slug exceeded the base length failed to insert | `PostgresError 23514 … violates check constraint "opportunities_slug_format"`; failing row slug ended `…-gov--9ebe784d` | truncation now happens before the hash suffix and trailing hyphens are trimmed (`slugWithSuffix`) (V-11) |
| V-D4 | The closing date was taken from the opening date printed immediately before the label | CEF draft `closes_at = 2017-03-08` while the page says `Closing date : 31 March 2035` | the cue window reads forward from the label first, with a short look-back only for the reverse layout (V-10) |
| V-D5 | An impossible year could be stored as a closing date | draft `closes_at = 1016-11-02` from a cookie-banner page | `parseDate` bounds the accepted year range (V-09) |
| V-D6 | Listing-page navigation was ingested as opportunity documents | candidates titled `Skip to main content` and the listing URL itself | connector excludes the listing page, fragment-only links and skip links (V-08) |
| V-D7 | A cookie-banner `h2` beat the page `h1` as the title | drafts titled `Cookies on Find a grant` | title precedence is page `h1` → document title → first heading (V-12) |
| V-D8 | `tests/api/auth-boundary.test.ts` depended on the caller's shell: an exported `AUTH_SECRET` turned the "unconfigured" assertions into 500s | `expected 500 to be 503` in a shell that exported the secret; passed with `env -u AUTH_SECRET` | the test deletes `AUTH_SECRET` and calls `resetEnvCache()` around each case |
| V-D9 | The schema and seed tests still asserted the pre-expansion inventory | `expected [ 'administrative_regions', …(94) ] to deeply equal […(92) ]`; `expected [… 15 codes] to deeply equal [ 'GB', 'NG' ]` | inventory updated to 95 tables and the 15 reference countries |

### Limitations recorded, not fixed

| ID | Limitation | Why it is not a defect |
|---|---|---|
| V-L1 | Titles keep the publisher's site suffix (`Community and Environment Fund (CEF) … - GOV-UK Find a grant`) | Cosmetic; the reviewer edits the title before publishing. A site-suffix stripper needs cross-page context, so it is scheduled with the extraction work rather than guessed here |
| V-L2 | A page that publishes no `og:site_name` and no `h1` can still fall back to a banner heading | The title precedence fix covers the pages that have an `h1`; the remaining cases need a per-publisher rule (roadmap P19.2) |
| V-L3 | The three drafts created before V-D3 and V-D4 were fixed still carry the wrong closing dates | They are `draft` rows, invisible to the public catalogue; the pilot is re-run after the fix and the stale rows are evidence, not published data. An operator must discard or re-derive them before publishing |
| V-L4 | `summary` and `description` can still contain cookie-banner and navigation text | Unpublished drafts; recorded under R-176 |
| V-L5 | The AI path was exercised with an injected analyser only | No Gemini key is configured in this environment; the live call is untested (R-177) |
| V-L6 | 30 of 41 registered sources remain `discovered` and cannot run | Governance review is per source by design (F-03); running them is P19.1 |

## §W — P19.1a: pilot extraction quality, draft re-derivation and listing scope (2026-12-05, branch `feat/caravan-foundation`)

Two approved pilot sources (`find-a-grant-uk`, `gov-uk-innovation-funding`) were run
against their live pages, the defects in the extracted drafts were traced to the
extractor, fixed, and every existing draft was re-derived from its source page.
No opportunity was verified or published in this stage: all rows remain `draft`.

| ID | Claim | Method | Observed result | Status |
|---|---|---|---|---|
| W-01 | The page heading is used as the title, not the `<title>` with its site suffix | `tests/unit/discovery-extraction.test.ts` › "page title and type precedence"; live fetch of five `find-government-grants…` pages | `Connect Fund`, `England Woodland Creation Offer (EWCO)`, `Trees, woodlands and forestry - Woodland Creation Planning Grant` — suffix ` - GOV-UK Find a grant` gone | VERIFIED |
| W-02 | A caption inside the `h1` (`Funding competition`) is not part of the title | `tests/unit/discovery-parsers.test.ts` › "reads the h1 without a leading caption element"; IFS pages | `Healthy Soils and Water for a Sustainable Environment` instead of `Funding competition` | VERIFIED |
| W-03 | A page that states its funding type is classified by that label, not by a keyword scan | `tests/unit/discovery-normalisation.test.ts` › "reads an explicitly labelled funding type"; IFS drafts | `opportunityType = grant`, `financialInstrument = grant` on all 8 IFS drafts (were `competition`/`prize`) | VERIFIED |
| W-04 | An opening label cannot take the date that belongs to the closing label | `tests/unit/discovery-normalisation.test.ts` › "does not let an opening label take the closing date" | `Opening date : 1 December 2015 … Closing date : 31 March 2030` yields `opens = 2015-12-01`, `closes = 2030-03-31` | TESTED |
| W-05 | An incidental cue ("this link opens in a new tab") does not produce a date | same suite › "ignores an incidental cue with no date beside it" | no opening date is reported; the deadline still resolves | TESTED |
| W-06 | A link that leaves the source's allow-list is refused before it is fetched | `tests/db/discovery.test.ts` › "does not turn an off-domain listing link into an opportunity"; live IFS run | `rejectedCount = 1`, `failedCount = 0`, no candidate row, no draft, run `succeeded` | VERIFIED |
| W-07 | A refused link is recorded as a policy rejection, not a source failure | `discovery_runs.rejected_count` (newly written); live IFS run | `rejectedCount = 1`, `failedCount = 0`, `status = succeeded` (previously `partial`) | VERIFIED |
| W-08 | A page that publishes only page chrome does not become a draft | `tests/unit/discovery-extraction.test.ts` › "does not name a programme from a cookie banner" | document title is `null` and `createDraftFromCandidate` returns before writing | TESTED |
| W-09 | Competing award figures are reported as ambiguous, and the raw list is capped | `tests/unit/discovery-extraction.test.ts` › "keeps a long list of figures readable…" | `funding.kind.status = ambiguous`, `raw` ends `(+1 more)`, warning `award_amount_ambiguous` | TESTED |
| W-10 | An existing draft is re-derived from its live page without being published | `npm run drafts:remediate -- --source find-a-grant-uk --apply`; `--source gov-uk-innovation-funding --apply` | 8 drafts updated (title, `opens_at`, `closes_at`, type, instrument, structure); all remain `draft` | VERIFIED |
| W-11 | Re-derived dates match the publisher's statement | page text read for all five `find-a-grant` pages and three IFS competitions | e.g. Connect Fund `opens 2026-11-02`, `closes 2026-12-18`; CEF `closes 2035-03-31`; ADOPT Round 11 `opens 2026-12-03`, `closes 2027-02-03` | VERIFIED |
| W-12 | A second run of an unchanged source creates no duplicate drafts | two consecutive runs of both sources | `duplicateCount = 10 / 9`, `draftCount = 0`, `changedCount = 0` on the second run | VERIFIED |
| W-13 | A per-unit rate is not stored as the award | `tests/unit/discovery-extraction.test.ts` › "does not store a per-hectare rate as the award"; EWCO draft re-derived | `fixed_award`/`funding_max` cleared on EWCO (`£10,200 per hectare`); warning `award_is_unit_rate`; a `£75,000 per project` cap still stores as `max` | VERIFIED |
| W-14 | Every gate passes after the changes | `NODE_ENV=test npx vitest run --project unit`; `--project db`; `npx tsc --noEmit`; `npm run lint`; `npm run format:check` | unit 520/520 (50 files), db 436/436 (38 files), tsc/lint/prettier clean | VERIFIED |
| W-15 | The committed code reproduces the pilot on a clean database | Container reset lost the local PostgreSQL and its data; reinstalled PostgreSQL 17.12, created `caravan_dev`, `npm run db:migrate` (27/27), `db:seed`, `db:seed:global` (32 registered), `source:govern review/transition/activate` for both pilot sources, then `pilot:run` for each | `find-a-grant-uk`: 5 retrieved, 5 extracted, 5 draft, 0 failed, 0 rejected. `gov-uk-innovation-funding`: 4 retrieved, 4 extracted, 3 draft, 1 duplicate, 1 rejected, 0 failed. 8 drafts total, sensible dates, EWCO with no amount | VERIFIED |
| W-16 | Nigerian source decisions are recorded per source with evidence, review and audit | `npm run source:manifest -- apply --confirm` (manifest 1.0.0 → 1.0.1); `discovery_sources`, `discovery_source_reviews`, `audit_events` in `caravan_dev` | 8 sources applied: LSETF and BOI `active` on `permitted` terms and robots; NEPC `retired` on `prohibited` terms; SMEDAN `blocked` on a defaced robots file; NITDA and TETFund `under_review`. 25 review rows and 25 audit events (`compliance_reviewed` 7, `retrieval_updated` 8, `status_changed` 10) | VERIFIED |
| W-17 | Governance state is reproducible on a clean database from the committed manifest | created `caravan_replay`; `db:migrate`, `db:seed`, `db:seed:global`, `source:govern seed` (10 Nigerian sources, 0 active), then `source:manifest apply --confirm` | before: 0 `active`; after: exactly 4 `active` (2 UK, 2 NG), 1 `blocked`, 1 `retired`, 2 `under_review`, 4 `paused`, 30 `discovered`; 25 review rows; 25 audit events; 0 opportunities and 0 candidates (the manifest restores governance, not data). Re-running `plan` reports `noChange: 8` | VERIFIED |
| W-18 | Approved Nigerian sources retrieve and extract end to end | `DISCOVERY_ENABLED=true DISCOVERY_ALLOW_NETWORK=true npm run pilot:run -- <slug> --reviewed …` | `bank-of-industry`: 3 retrieved, 3 extracted, 3 drafts, 0 failed, 0 rejected (15 s). `lagos-state-employment-trust-fund`: 1 retrieved, 1 extracted, 1 draft, 0 failed, 0 rejected. LSETF funding recorded as `ambiguous` with raw `N50,000 \| N500,000 \| N=500,000 (+14 more)`; BOI drafts are news/nav pages and are not publishable (F-48) | VERIFIED |
| W-19 | A run fetches the approved listing URL rather than the home page | `tests/db/discovery.test.ts` › "fetches the approved listing URL instead of the publisher's home page" and "refuses a listing URL outside the allow-list"; live LSETF re-run | first fetch is `https://lsetf.ng/content/msme-loan-programme`; candidate title `MSME Loan Programme` (previously `https://lsetf.ng/` and the site tagline). An off-allow-list `opportunities_url` fails the run before any fetch | VERIFIED |
| W-20 | Every gate passes after the changes | `npx tsc --noEmit`; `npx eslint .`; `npx prettier --check .`; `vitest run --config vitest.unit.config.mts`; `--config vitest.db.config.mts` | unit + API 536/536 (51 files), database 451/451 (39 files), tsc/lint/prettier clean | VERIFIED |
| W-21 | Publisher rules replace the generic link heuristic for LSETF and BOI | `tests/unit/discovery-publishers.test.ts`; `tests/db/discovery-publishers.test.ts`; live `pilot:run-source` for both sources | BOI: 1 retrieved / 1 extracted / 1 draft ("Adaptation Fund", closes 2026-12-15, URL without trailing slash), every other link recorded as `link_filtered`; LSETF: 1 / 1 / duplicate 1 (draft exists), 0 failed | VERIFIED |
| W-22 | Tiered amounts are recorded per tier with the publisher's label and qualifier | `psql` on `caravan_dev`: `opportunity_funding_amounts` for "MSME Loan Programme"; `tests/db/discovery-publishers.test.ts` › "creates one draft and records every tier with its evidence" | six figures written for three tiers by the current pipeline (test asserts 6 rows with labels and `per person`/`per business` qualifiers). The pre-rule draft holds 7 rows with no labels, including ₦50bn — recorded as P19.2b, not rewritten | TESTED |
| W-23 | A live run no longer fails on long evidence | `discovery_runs` before/after the clamp | before: `status = failed`, `too_big` at `extracted.funding.instrument.components.1.evidence` (>400 chars); after: `status = succeeded`, retrieved 1 / extracted 1 / failed 0 | VERIFIED |
| W-24 | A category hub is refused rather than drafted | live check on `https://www.boi.ng/who-we-serve/msmes/`; `tests/db/discovery-publishers.test.ts` › "refuses a category hub…" | page type `listing`, reasons `url_hub`, `page_type_listing` run error, 0 drafts, 0 opportunity rows | VERIFIED |
| W-25 | Every gate passes after P19.2 | `npm run format:check`; `npm run lint`; `npm run typecheck`; `npm run test:unit`; `npm run test:db` | unit + API 592/592 (53 files); database 460/460 (40 files); format, lint and typecheck clean | VERIFIED |

### Defects found and fixed during this stage

| ID | Defect | Evidence | Fix |
|---|---|---|---|
| W-D1 | The `<title>` suffix was kept when the site published no `og:site_name` | drafts titled `… - GOV-UK Find a grant` | `titleField` strips a trailing `\|`/`-`/`:` segment when it is the only remaining one (W-01) |
| W-D2 | IFS pages produced `Funding competition` as the title | `h1` is `<span class="govuk-caption-l">Funding competition</span> Healthy Soils…` | `parseHtml` exposes `primaryHeading` with the caption stripped, and the title prefers it (W-02) |
| W-D3 | A labelled "Funding type: Grant" was overridden by the word "competition" on the page | IFS drafts typed `competition`, instrument `prize` | `classifyLabelledFundingType` is consulted before the keyword scan (W-03) |
| W-D4 | `extractNearCue` used the first cue only, with a 220-character window that ran into the next label | Trees/Woodland `opens_at = 2030-03-31` (the closing date); Connect Fund `opens_at` missing | the window stops at the next date label and every cue occurrence is tried (W-04, W-05) |
| W-D5 | An off-domain link on a listing page was fetched and turned into a draft | draft titled `feedback` pointing at `engagementhub.ukri.org` | `listing_page` documents are filtered by `isHostAllowed` before retrieval (W-06) |
| W-D13 | A run fetched `base_url`, so the approved `opportunities_url` was never retrieved and LSETF produced a draft from its home page | pre-fix LSETF candidate `https://lsetf.ng/`, title "Creating an enabling environment for job and wealth creation…" | `runSource` fetches `opportunities_url ?? base_url` and checks it against the allow-list before fetching (W-19) |
| W-D14 | `z.enum(sourceComplianceStatus)` failed to compile because the compliance status is a PostgreSQL enum | `source:manifest validate` reported `Invalid option: expected one of "source_compliance_status"…` | `z.enum(sourceComplianceStatus.enumValues)` |
| W-D15 | A secret-shaped field was silently stripped by Zod instead of being refused | `safeParse` accepted `{ apiKey: "sk-live-…" }` because unknown keys are stripped | the entry and manifest objects are `.strict()` and `parseManifest` scans the raw document for secret-shaped keys |
| W-D16 | The manifest could not record a first-decision refusal, because `discovered` had no path to `blocked` | SMEDAN and NEPC needed a decision before ever being reviewed | `SOURCE_TRANSITIONS` allows `discovered → blocked/retired` and `under_review → blocked/retired` |
| W-D6 | A policy refusal was counted as a processing failure, marking a healthy source `partial` | IFS run `status = partial`, `failedCount = 1`, `rejected_count = 0` | `RunCounts.rejectedCount` is written; refusals no longer touch `failedCount` (W-07) |
| W-D7 | `pickTitle` fell back to the boilerplate title after filtering every candidate | draft titled `Cookies on Find a grant` with `closes_at = 1016-11-02` | the fallback now returns `null`, so a chrome-only page yields no draft (W-08) |
| W-D8 | The ambiguous-amount `raw` joined every figure on the page | `£32 million \| £1 million \| £3 million \| …` | capped at three figures with a `(+n more)` suffix (W-09) |
| W-D9 | `updateOpportunityDraftRecord` accepted `financialInstrument` in its schema but never wrote it | IFS drafts kept `prize` after the type was corrected to `grant` | the field is in `UpdateOpportunityDraftInput` and in the `set` clause |
| W-D10 | Type-to-instrument and type-to-structure maps lived in the ingestion pipeline only | the remediation path could not derive them | both maps moved to `opportunities/instrument.ts` as `instrumentForType` / `structureForType` |
| W-D11 | A per-hectare rate was stored as the award, so EWCO read as a £10,200 grant | draft `funding_max_minor = 1020000` from `up to £10,200 per hectare` | `isUnitRateContext` treats a per-unit rate as not an award; the statement is kept and the warning names the reason (W-13) |
| W-D12 | `docs/DISCOVERY.md` documented `--source` for `source:govern`, but the script requires `--slug`, and `discovered → active` needs an intermediate `under_review` transition that the docs omitted | the documented command failed with "--slug is required for this command" and then "A source cannot move from discovered to active" | the docs now show `--slug` and the `transition --to under_review` step (W-15) |

### Limitations recorded, not fixed

| ID | Limitation | Why it is not a defect |
|---|---|---|
| W-L1 | Award amounts stay `ambiguous` on the pilot pages | The pages state conditional or per-unit figures ("a maximum of £75,000 per project", "up to £10,200 per hectare"), so a single award would be a guess. A reviewer sets the structure |
| W-L2 | Type is still keyword-priority when a page states no type | `award` outranks `grant` in the keyword list, so Connect Fund is typed `award`/`prize`. The label path fixes the pages that do state a type; the ordering itself is a vocabulary decision for review |
| W-L3 | `summary` and `description` can still contain navigation text | Unpublished drafts; recorded under R-176 |
| W-L4 | `scripts/draft-remediate.ts` re-reads live pages, so a publisher edit changes the patch it proposes | It writes drafts only, prints the patch, requires `--apply`, and refuses an opening date at or after the closing date. A reviewer still sees the diff |
| W-L5 | A draft carries no `last_source_checked_at`, so the inspection reports `never_checked` (high) | Deliberate: the field feeds the verification freshness rule, where a check within 60 days can stand in for an accepted availability claim. Only a recorded source check may set it, never a crawl. The candidate row keeps `retrieved_at` as the crawl evidence |
| W-L6 | Award amounts stay empty on 17 of 19 drafts | The pages state conditional, tiered or per-unit figures (W-L1); the reviewer chooses the figure or records the structure |
| W-L7 | Percentage co-funding is not modelled: the chargepoint page says "75% off the cost" and both drafts leave `cofunding_required` empty | The columns are boolean today; a percentage needs a column and a rule, so it is recorded for P19.2 rather than guessed as `true` |

## §X — P19.3: curated opportunity register, submission gate and ULTRON feed (2026-12-03, branch `feat/caravan-foundation`)

Research detail and excluded candidates: `CARAVAN_OPPORTUNITY_RESEARCH_REGISTER.md`.

| ID | Claim | Method | Observed result | Status |
|---|---|---|---|---|
| W-26 | Nine real programmes were researched from official funder pages and recorded with their own URL, provider, geography, dates and funding wording | `governance/opportunity-register.json`; pages read by hand on 2026-12-03 | 9 rows, all `https` funder pages (UKRI ×8, PTDF ×1); every figure copied, none converted | VERIFIED |
| W-27 | The register is a discovery source, not a publication list | `npm run source:govern -- seed --slug caravan-curated-register`; `psql` on `discovery_sources` | one source row, `status = active`, `reliability = official_primary`, terms and robots `permitted` with the committed file as evidence | VERIFIED |
| W-28 | Import creates drafts with evidence, and dedupes against existing records | `npm run discovery:run -- --source caravan-curated-register --import governance/opportunity-register.json` (dry run, then live) | dry run 9 retrieved / 9 extracted / 0 failed; live run 9 extracted, 3 duplicate matches, 6 new drafts | VERIFIED |
| W-29 | Duplicate matches are recorded for review, not merged | `psql` on `discovery_candidate_matches` | 4 rows `pending_review`: ADOPT Round 11 and RoR Security Hub at 1000 bp (re-discoveries of records drafted from the UKRI source), AI hardware strand 2 at 728 bp and strand one at 898 bp against the strand 2 record | VERIFIED |
| W-30 | Every imported draft carries its evidence claims | `psql` on `opportunity_evidence` grouped by opportunity | 6–10 claims per draft across 8 claim kinds (provider identity, purpose, deadline, amount, eligibility…) | VERIFIED |
| W-31 | The submission gate refuses records a reviewer cannot judge | `npm run register:submit` (report) | 20 drafts: 13 ready, 7 held — held for "no closing or opening date evidenced" and/or an unresolved duplicate match | VERIFIED |
| W-32 | Ready records reach the review queue and stop there | `npm run register:submit -- --apply`; `select status, count(*) from opportunities` | 13 `pending_review`, 7 `draft`; no record was verified or published by the command | VERIFIED |
| W-33 | The ULTRON feed is closed unless a service credential is configured and presented | `tests/unit/ultron-credential.test.ts`; `tests/api/ultron-feed.test.ts` | 503 when unset, 401 when wrong, scope `opportunities.read` when correct; both refusals happen before the database is touched | TESTED |
| W-34 | The feed exposes published rows only, with a fixed field list | `tests/db/ultron-feed.test.ts` | a published record appears, a draft does not; the key set is asserted exactly; page size clamps to 50; country filter works | TESTED |
| W-36 | The register source cannot be crawled, only imported | `npm run discovery:run -- --source caravan-curated-register` with `DISCOVERY_ENABLED=true DISCOVERY_ALLOW_NETWORK=true`; `tests/unit/discovery-import-only.test.ts` | `discovery_run_failed: "This source is imported from a committed file; run it with --import."`; the helper returns false for a missing, empty or non-boolean flag | VERIFIED |
| W-37 | The register source's decision is committed, not only in the database | `npm run source:manifest -- validate/plan/apply --confirm`; `psql` on `discovery_sources` | manifest entry `approved_with_restrictions` (import-only, official-URL rule); plan first refused because the database review was newer, then applied after the dates were aligned; the row now carries the opportunities URL, the three restrictions and `importOnly: true` | VERIFIED |
| W-35 | Every gate passes after P19.3 | `npm run typecheck`; `npm run lint`; `npm run format:check`; `npm run test:unit`; `npm run test:db`; `npm run build` | unit + API 605/605 (57 files); database 464/464 (41 files); typecheck, lint, format and build clean | VERIFIED |

### Limitations recorded, not fixed

| ID | Limitation | Why it is not a defect |
|---|---|---|
| W-L8 | A page that states several figures ("up to £5 million", "£50,000–£200,000") keeps every statement but leaves the normalised award empty, so the record shows no `award_amount` claim | The statements are stored with their wording; choosing one as "the award" would be a guess. The gate warns instead of blocking, and a reviewer sets the structure |
| W-L9 | PTDF states its deadline as "three calendar months from the first date of publication", so `closes_at` is empty | Recording an invented date would be fabrication. The rule is in the record and the reviewer sets the date |
| W-L10 | Nigerian coverage in the register is one record | The Nigerian candidates researched were either not open, not retrievable, or not yet cleared by source policy; each is listed with its reason in the research register |
| W-L13 | The public catalogue and the ULTRON feed are empty in this environment, because no record has been verified and published | 20 opportunities exist (13 `pending_review`, 7 `draft`) and 0 are `published`. That is the pipeline working as designed — verification is a person's decision — not a failure, and it is why no opportunity is claimed as live |
| W-L12 | Title similarity matches "strand one" to "strand two" of the same programme (898 bp), which is a different call | The match is a question for a reviewer, not a merge: nothing is combined automatically, and the record stays `pending_review` until a person decides. A strand-aware rule belongs with the duplicate-scoring work |
| W-L11 | The ULTRON credential is a single environment secret, not a table of revocable per-client credentials | Rotation is a redeploy and there is one consumer. A credential table, `metrics.read` and signed webhooks are the next prompt's work |

## §Y — P19.3a: evidence-assisted AI extraction, cost control and operator console (2026-12-03, branch `feat/caravan-foundation`)

Scope: the Gemini path was rebuilt so a model can only propose claims that quote the page, every
call is priced from a published rate card, spend is bounded before the call, and an operator can
see — and test — the provider from the admin console. No key is present in this environment, so
the live leg is recorded as NOT_CONFIGURED rather than passed.

| ID | Claim | Method | Observed result | Status |
|---|---|---|---|---|
| Y-01 | A claim is stored only with a verbatim quote found in the fetched page, and carries how strong the evidence is | `tests/unit/intelligence-gemini.test.ts`; `tests/unit/intelligence-provider.test.ts` | `verifyClaims` drops a claim whose quote is not locatable; each kept claim carries `basis` (`explicit`/`ambiguous`/`inferred`) and `evidenceVerified`, which is true only for `explicit`; an inferred or ambiguous claim is kept for a reviewer and never verified | TESTED |
| Y-02 | The database records the prompt version and the provider's own accounting for each call | migration `0028`; `tests/db/intelligence-usage.test.ts` | `ai_invocations` now holds `prompt_version`, `prompt_tokens`, `output_tokens`, `thought_tokens`, `total_tokens`, `attempts`, `model_reported` and `estimated_cost_micros`; `ai_suggestions` holds `basis` (with a database check constraint) and `confidence_basis_points` | TESTED |
| Y-03 | A model substitution is reported, not hidden | `tests/unit/intelligence-provider.test.ts` | requesting `gemini-2.5-flash` and receiving `gemini-3.5-flash-lite-001` sets `modelRouted = true` and keeps both names on the record | TESTED |
| Y-04 | Cost is estimated only from a published rate card, and an unpriced model is recorded as COST_UNKNOWN | `tests/unit/intelligence-pricing.test.ts`; `tests/db/intelligence-usage.test.ts` | 1M input + 1M output tokens = 2,800,000 micro-dollars; an unlisted model or missing token counts return `known: false` and the row stores `NULL`; `usageWindow` counts those calls as `unpricedRequests` rather than zero cost | TESTED |
| Y-05 | The daily request and spend ceilings are enforced before the provider is called | `tests/db/intelligence-usage.test.ts` | with the ceiling reached, `assertBudget` throws `RATE_LIMITED` and no call is made; the window is rolling and read from the database, so a restart does not reset it | TESTED |
| Y-06 | Per-request ceilings cannot be raised beyond a safe maximum by configuration | `tests/unit/intelligence-budget.test.ts` | 999,999 for every limit clamps to 40,000 characters, 8,192 output tokens, 120 requests/minute, 50 per run, 2,000 per day and $1,000 per day; a negative or empty value falls back to the default | TESTED |
| Y-07 | A prompt larger than the ceiling is refused without a network call, and retries are bounded | `tests/unit/intelligence-provider.test.ts` | 1,500 characters against a 1,000 ceiling throws `input_too_large` with zero fetches; three consecutive 503s with `maxRetries = 1` produce exactly two fetches then a `server` error; an aborted request is a `timeout` | TESTED |
| Y-08 | The key cannot leak through an error or the admin console | `tests/unit/intelligence-provider.test.ts`; browser run of `/admin/intelligence` | a 403 body containing the key throws a message where the key is `[redacted]`; the status payload reports `configured: false` and the reason, never a key; the page renders "GEMINI_API_KEY is not set" | TESTED + browser-observed |
| Y-09 | The provider test is a real request and is refused to a caller without platform operation | `tests/db/intelligence-usage.test.ts`; `tests/api/intelligence-admin.test.ts` | a reviewer holding only `discovery.run` gets `FORBIDDEN` and no invocation row is written; a 200 from the provider yields `live: true` with tokens and cost; a 403 is recorded as `failed`/`auth`, never as success; without a session the routes answer 401 before the database is touched | TESTED |
| Y-10 | With no key, the console and the API report NOT_CONFIGURED and the analysis path writes nothing | `npm run intelligence:evaluate`; authenticated `GET /api/v1/admin/intelligence`; `POST /api/v1/admin/intelligence/test` | evaluate prints `status: NOT_CONFIGURED` with the seven case ids and no results; the API test returns `503 NOT_CONFIGURED`; `analyseSourceForReviewer` records a `skipped` invocation and the opportunity count is unchanged | VERIFIED (local dev server, real session) |
| Y-11 | The evaluation harness refuses to fetch a source whose governance limits retrieval | `governance/ai-evaluation-cases.json`; `scripts/intelligence-evaluate.ts` | the BOI case is `stored-only` and is reported `SKIPPED_RESTRICTED`; the run is capped by `--max-calls` and the daily budget | TESTED (unit-level), NOT_RUN live |
| Y-12 | An AI call cannot change verification or publication | `tests/db/intelligence-usage.test.ts`; route review | the intelligence service writes only `ai_invocations` and `ai_suggestions`; there is no call to `recordReviewDecision`, `transitionOpportunity` or any publication path | TESTED |
| Y-13 | Every gate passes after P19.3a | `npm run typecheck`; `npm run lint`; `npm run format:check`; `npm run test:unit`; `npm run test:db`; `npm run build`; `npx playwright test` | unit + API 635/635 (61 files); database 473/473 (42 files); browser 65/65 (8 files) against the production build on port 3100; typecheck, lint, format and build clean | VERIFIED |
| Y-14 | The console is closed to a visitor without a session, and the browser suite proves it | `tests/e2e/intelligence.spec.ts` (4 tests) | `/admin/intelligence` redirects to `/login?next=/admin/intelligence`; `GET /api/v1/admin/intelligence` and `POST /api/v1/admin/intelligence/test` answer 401; `/admin` is absent from the sitemap | VERIFIED (browser) |

### Defects found and fixed during this stage

| ID | Defect | Fix |
|---|---|---|
| Y-D1 | `drizzle-kit generate` re-emitted the enum additions that migration `0027` already applied, so the new migration would have failed on `ADD VALUE` for an existing label | the duplicate statements were removed from `0028` before it was applied; the file now contains only the AI columns |
| Y-D2 | `0028` carried a `when` timestamp earlier than `0027`, and drizzle applies only entries newer than the last applied migration, so it was skipped silently and the runner reported "1 migration(s) not applied" with no error | the journal entry was corrected to a later timestamp; the runner then applied it and reported `UP_TO_DATE` (29/29) |
| Y-D3 | A local reviewer-provisioning CLI run failed because `server-only` cannot load under plain `tsx` | not fixed in this stage; the browser fixture was created directly in the dev database, used once, and revoked (credentials deleted, grant revoked with a reason). The CLI path is unchanged and remains the documented provisioning route |

### Limitations recorded, not fixed

| ID | Limitation | Why it is not a defect |
|---|---|---|
| Y-L1 | No live Gemini call has been made in this environment, so latency, real token counts, extraction quality and cost per page are unmeasured | There is no key. The harness, the console and the budget exist; the measurement is one command away once a key is present. Nothing above claims a live result |
| Y-L2 | The rate card covers two model identifiers and is transcribed, not fetched at runtime | Prices change; an unknown model is `COST_UNKNOWN` rather than a guess, and the admin page shows the rate, its source URL and the date it was verified |
| Y-L3 | The evaluation's scoring is substring matching against register expectations | It answers "did the model reproduce the figure and the date", not "is the extraction correct in every field". A wrong-but-quoted claim passes |
| Y-L4 | The admin page's live-test button is disabled while the provider is unconfigured | A simulated success would be worse than no button; the API and the page both explain why |
| Y-L5 | `prompt_version` is a constant, not a stored prompt body | The prompt text lives in code; the version identifies it, which is enough to compare results across builds |
| Y-L6 | The browser suite needs `npm run e2e:fixtures` against the same database before the catalogue filter spec passes | The fixtures are labelled "E2E Fixture" and the script refuses to run in production or without `E2E_FIXTURES_ALLOWED=1`; without them six instrument-filter tests fail on an empty catalogue, which is an environment step, not a code defect |

## §Z — Stage 2: one page, several calls (2026-12-03, branch `feat/caravan-foundation`)

Scope: a publisher page that states more than one call is split at the publisher's own heading, so
each call becomes its own record with its own text, evidence and quality gate. The trigger is the
Bank of Industry Adaptation Fund page, which states two concurrent REOIs (EE1 and EE2). Before this
stage the page produced one record, so one call's role, requirements and closing time were attached
to the other — a data-integrity defect, not a cosmetic one.

| ID | Claim | Method | Observed result | Status |
|---|---|---|---|---|
| Z-01 | The rule, not the extractor, decides what counts as a separate call | `tests/unit/discovery-publisher-sections.test.ts` | the page is split only at headings matching the rule's `headingPattern`; a page whose headings are "Delivery structure" or "Key facts" is not split, and a page with a single matching heading stays one record (`minSections: 2`) | TESTED |
| Z-02 | A section ends at the next heading of the same or higher rank | `tests/unit/discovery-publisher-sections.test.ts` | EE2's text stops at "Apply for one role only"; the "Enquiries" paragraph and its email address appear in neither call's text | TESTED |
| Z-03 | Each call keeps only its own wording | `tests/unit/discovery-publisher-sections.test.ts`; `tests/db/discovery-publishers.test.ts` | EE1's text does not contain "independently verify" and EE2's does not contain "pipeline development"; the same holds for the stored evidence excerpts | TESTED |
| Z-04 | One page produces two drafts, both citing the page | `tests/db/discovery-publishers.test.ts` | the trimmed copy of the live page yields `draftCount: 2`; both candidates carry the page's canonical URL and distinct `section_key` values; each draft has one pending source naming the page and its own section | TESTED |
| Z-05 | Re-observing the page neither merges the calls nor creates a third record | `tests/db/discovery-publishers.test.ts` | the second run reports `draftCount: 0`, `duplicateCount: 2`; the candidate rows are marked `duplicate`; the opportunity count stays at two | TESTED |
| Z-06 | Two calls on one page are recorded as related, never as one record | `tests/unit/discovery-normalisation.test.ts` | a candidate whose page matches but whose section differs returns `related` with `relatedBy: same_page_different_call`; the same section returns `exact_duplicate`; title similarity is not computed across the section boundary | TESTED |
| Z-07 | The programme's instrument is read from the programme text, not guessed per call | `tests/db/discovery-publishers.test.ts` | the adaptation-fund record still carries `loan` and `grant` components ("partially repayable", "Large Grants"), which the page states above the call headings; amounts, dates and eligibility still come from the call's own text | TESTED |
| Z-08 | The section is part of the record's identity in the database | migration `0029`; `tests/db/discovery-publishers.test.ts` | `discovery_candidates` and `opportunity_sources` hold `section_key` (default `''`) and `section_label`; the candidate uniqueness index is now `(source_id, canonical_url, section_key)`; applied 30/30 | VERIFIED (local database) |
| Z-09 | Every gate passes after Stage 2 | `npm run typecheck`; `npm run lint`; `npm run format:check`; `npm run test:unit`; `npm run test:db` | unit + API 645/645 (62 files); database 475/475 (42 files); typecheck, lint and format clean | VERIFIED |

### Defects found and fixed during this stage

| ID | Defect | Fix |
|---|---|---|
| Z-D1 | The same silent-skip defect as Y-D2 recurred: `drizzle-kit generate` stamped `0029` with a timestamp earlier than `0028`, so the runner skipped it and reported "1 migration(s) not applied" while exiting without an error | the journal entry was corrected, and `runMigrations` now validates that journal `when` values increase strictly before calling the migrator, so a future out-of-order entry fails loudly instead of leaving the schema behind the code |
| Z-D2 | Two calls on one page share most of their wording, so title similarity scored them as a possible duplicate even though they are distinct records | a record whose canonical URL matches with a different section is now excluded from title comparison and reported as `related` |

### Limitations recorded, not fixed

| ID | Limitation | Why it is not a defect |
|---|---|---|
| Z-L1 | Section splitting is per-publisher configuration; a page that states several calls without a stable heading is still one record | The pattern is a publisher fact, reviewed like the rest of the rule. Guessing structure from layout would be the fabrication this platform exists to avoid; the rule's `notes` and version record the decision |
| Z-L2 | A split section's description is shorter than the whole page's, so a reader sees the call, not the programme narrative | The programme narrative is not a per-call fact. The record's title names both the fund and the call, and the source link is the page |
| Z-L3 | Only the Bank of Industry rule declares sections | It is the only publisher in the register observed to state concurrent calls on one page; LSETF's page states one programme |

## §AA — Stage 3: draft remediation and funding structures (2026-12-03, branch `feat/caravan-foundation`)

Scope: a draft is written by whatever extractor ran on the day, so a parser fix does not reach drafts
that already exist. The LSETF draft still carried seven unlabelled rows from an earlier build,
including a ₦50bn figure. `drafts:remediate` re-derived the page but read it with the generic
extractor, ignoring the publisher rule, and never touched the statement rows. This stage makes the
command read the page the way ingestion reads it, and replace the statement set as one unit.

| ID | Claim | Method | Observed result | Status |
|---|---|---|---|---|
| AA-01 | The command reads the page with the publisher rule, not the generic extractor | `tests/db/draft-remediation.test.ts`; `src/modules/discovery/remediation.ts` | the plan for a LSETF draft yields six labelled tier rows; the generic extractor yields none | TESTED |
| AA-02 | A draft on a sectioned page is re-derived from its own call, not the whole page | `tests/db/draft-remediation.test.ts` | re-planning either Adaptation Fund draft against its `section_key` reports no change; a key the page no longer carries reports `section_not_found` instead of rewriting the draft | TESTED |
| AA-03 | The statement rows are replaced as one set, so a corrected figure never sits beside the one it replaced | `tests/db/draft-remediation.test.ts`; `replaceFundingAmounts` | a draft holding one stale ₦10,000 row ends with exactly the six rows the page supports, each with its tier label | TESTED |
| AA-04 | Re-running the command is a no-op | `tests/db/draft-remediation.test.ts`; `tests/unit/discovery-remediation.test.ts` | planning against the result of the first plan returns an empty patch and `amountsChanged: false` | TESTED |
| AA-05 | A record that has left the draft state is refused, not rewritten | `tests/db/draft-remediation.test.ts` | `replaceFundingAmounts` and `updateOpportunityDraftRecord` both reject a `verified` record with "Only a draft or rejected opportunity can be edited", and the rows are unchanged | TESTED |
| AA-06 | A page that no longer states a field does not erase it | `tests/unit/discovery-remediation.test.ts`; `tests/db/draft-remediation.test.ts` | a page reduced to its heading produces no `closesAt` patch and no statement change; only a stated value is written | TESTED |
| AA-07 | An award is money being awarded, not a prize (W-L2) | `tests/unit/instrument.test.ts` | `deriveInstrument("award", null)` is `grant`; `prize` and `competition` still derive `prize`; a draft typed `award` with a `prize` instrument is reported as inconsistent | TESTED |
| AA-08 | Every gate passes after Stage 3 | `npm run typecheck`; `npm run lint`; `npm run format:check`; `npm run test:unit`; `npm run test:db` | unit 654/654 (63 files); database 480/480 (43 files); typecheck, lint and format clean | VERIFIED |

### Limitations recorded, not fixed

| ID | Limitation | Why it is not a defect |
|---|---|---|
| AA-L1 | A page that states several figures still leaves the normalised award empty (W-L8) | The statements are stored and shown with their wording; picking one as "the award" would be a guess. A structure-aware amount model is a product decision, not a parser fix |
| AA-L2 | The command must be run per source; nothing schedules it | A parser fix is a deliberate act with a review, not a background job that silently rewrites drafts. Running it needs an operator and a dry run first |
| AA-L3 | The plan compares stored statements by wording, so a publisher that rewords a figure without changing it produces a write | The write is the same figure with the new wording, which is what the page says; the alternative is ignoring a restated sentence |

## §AB — Stage 4: P18 daily scheduler, freshness and run history (2026-12-03, branch `feat/caravan-foundation`)

Scope: discovery had no durable trigger. `runDueSources` existed and was correct, but nothing
outside a person at a terminal could call it, the admin console printed a hardcoded "not
configured" line, and no record told a configured schedule from a working one.

| ID | Claim | Method | Observed result | Status |
|---|---|---|---|---|
| AB-01 | The scheduler endpoint is off unless a secret is set | `tests/api/cron-discovery.test.ts` | with `DISCOVERY_SCHEDULER_SECRET` unset, `GET` and `POST` both answer `503 NOT_CONFIGURED` before the database is touched | TESTED |
| AB-02 | A weak secret is refused, not accepted | `tests/api/cron-discovery.test.ts` | a 9-character secret is treated as unset and the route answers `503` | TESTED |
| AB-03 | A missing, wrong or non-bearer credential is refused | `tests/api/cron-discovery.test.ts` | all three answer `401 UNAUTHORIZED`; the comparison is constant-time | TESTED |
| AB-04 | A valid credential reaches the same run path a reviewer uses | `tests/api/cron-discovery.test.ts`; `tests/db/discovery-scheduler.test.ts` | the route calls `runDueDiscoverySources`; a scheduled pass over an active source completes with `trigger = 'schedule'` and produces drafts only | TESTED |
| AB-05 | A source is not run twice inside its polling interval | `tests/db/discovery-scheduler.test.ts` | the second pass reports `attempted: 0` and starts nothing | TESTED |
| AB-06 | A failed pass records the attempt and waits for the next cadence | `tests/db/discovery-scheduler.test.ts` | the failed run is stored with an error summary and the next immediate pass finds nothing due, so a failing source is not hammered | TESTED |
| AB-07 | A run left by a dead process is reaped, and the source then runs | `tests/db/discovery-scheduler.test.ts` | a `running` row four hours old becomes `failed` with "reaped", and the pass proceeds | TESTED |
| AB-08 | The console separates a configured schedule from a working one | `src/app/admin/discovery/page.tsx`; `tests/db/discovery-overview.test.ts` | state is `NOT_CONFIGURED` without a secret, `CONFIGURED_NOT_YET_VERIFIED` until a `schedule` run completes, `VERIFIED` after; scheduled and manual runs are counted separately | TESTED |
| AB-09 | Freshness is counted from source rows, not estimated | `tests/db/discovery-overview.test.ts` | a never-attempted active source counts as due; one retrieved a minute ago counts as neither due nor overdue; one last seen three days ago on a daily cadence counts as both | TESTED |
| AB-10 | A reader can see when a record was last checked | `src/app/opportunities/[slug]/page.tsx` | each source line on the public page states "checked <date>" from `opportunity_sources.last_checked_at` | IMPLEMENTED (existing) |
| AB-11 | Readiness calls an armed scheduler degraded, not ready | `tests/unit/health.test.ts` | with a secret set, `checks.scheduler.state` is `DEGRADED` and names `/api/cron/discovery`; it never blocks readiness, because a schedule is not a gate on serving pages | TESTED |
| AB-12 | A browser caller is refused the same way the unit tests refuse one | `tests/e2e/security.spec.ts` | over HTTP against the built app, `GET` without a credential and `POST` with a guessed token both answer `503 NOT_CONFIGURED` in this environment, and no run is created | VERIFIED (browser) |
| AB-13 | Every gate passes after Stage 4 | `npm run typecheck`; `npm run lint`; `npm run format:check`; `npm run test:unit` (64 files, 660 tests); `npm run test:db` (44 files, 487 tests) | all passed; `npm run build` succeeded; `npx playwright test` ran 67 journeys with 0 failures | VERIFIED |

### Limitations recorded, not fixed

| ID | Limitation | Why it is not a defect |
|---|---|---|
| AB-L1 | No hosted cron is provisioned in this environment, so the schedule reads `NOT_CONFIGURED` | Provisioning is a deployment decision with a secret and a platform account; the code and the console state are ready, and the console says so plainly instead of claiming a schedule |
| AB-L2 | The endpoint runs at most 20 sources per call | A single HTTP request should not run an unbounded number of fetches; a daily pass with 20 sources covers the current register many times over, and the limit is a query parameter an operator can raise deliberately |
| AB-L3 | A source that keeps failing stays `active` and is retried once per cadence | Automatic suspension would let one bad afternoon remove an official source; a reviewer decides. The console shows overdue and failure counts |

## §AC — Stage 5: funding statements, second-person publication and signed-in browser journeys (2026-12-03, branch `feat/caravan-foundation`)

Scope: three gaps that a launch review would have caught. The catalogue showed one "amount" for
pages that state a rate, a pool and a cap; a single reviewer could verify and publish a record,
which defeats the point of a second check; and the browser suite tested the public shell but never
signed in, so no administrative or tenant journey was exercised end to end.

| ID | Claim | Method | Observed result | Status |
|---|---|---|---|---|
| AC-01 | A rate, a pool and a cap survive as separate statements, not one number | `tests/unit/funding-statements.test.ts`; `tests/db/funding-statements.test.ts` | `formatFunding` renders money, rate (basis points), range, pool, cap and "up to" statements with their own wording; a rate never prints as a cash award; statements round-trip through `opportunity_funding_statements` | TESTED |
| AC-02 | The reviewer who verified a record cannot publish it | `tests/db/review-lifecycle.test.ts` | `publishOpportunity` answers `FORBIDDEN` with `SECOND_PERSON_REQUIRED`; the record stays `verified`; the audit row names the verifier and the refused publisher | TESTED |
| AC-03 | The refusal is visible before the button is pressed | `src/modules/review/inspection.ts`; `tests/db/review-lifecycle.test.ts` | inspection reports the same blocker, so the record screen disables publication instead of failing on submit | TESTED |
| AC-04 | A reviewer grant opens the queue and nothing else | `tests/e2e/admin.spec.ts` | signed in as a real reviewer with `review_queue.read` + `review_opportunity.verify`: `/admin` lists "Opportunity review" and does not list "Audit trail" or "Commercial administration"; `/review` renders the queue | VERIFIED (browser) |
| AC-05 | A gated area explains itself and an applicant is turned away | `tests/e2e/admin.spec.ts` | `/admin/audit` redirects to `/admin?error=…` and the page now renders that reason; an applicant at `/admin` lands on `/account?error=…` with "Administrative access required" shown, and `/review` shows the reviewer gate rather than the queue | VERIFIED (browser) |
| AC-06 | An owner reaches every workspace tab | `tests/e2e/organisation.spec.ts` | `/organisation` lists the workspace; overview, members, settings, reports and audit all answer below 400 for the owner | VERIFIED (browser) |
| AC-07 | Another account cannot open a workspace by its URL | `tests/e2e/organisation.spec.ts` | an account in no organisation sees the empty state, and the owner's workspace URL answers `404` for it with no organisation content in the body | VERIFIED (browser) |
| AC-08 | No public page overflows at any supported width | `tests/e2e/responsive.spec.ts` | seven routes × seven widths (360, 390, 430, 768, 1024, 1280, 1440) = 49 checks. Before the fix the header measured 1142 px inside a 1024 px viewport on every page; after moving the desktop nav from `lg` to `xl`, all 49 pass | VERIFIED (browser) |
| AC-09 | Fixture accounts cannot reach a live database | `scripts/e2e-accounts.ts` | the script exits unless `E2E_FIXTURES_ALLOWED=1` and refuses `NODE_ENV=production`; every address ends `@caravan.test` and every name is prefixed "E2E" | TESTED |
| AC-10 | The remediation plan reads the same statements the page shows | `tests/db/funding-statements.test.ts` | a source restating a pool rewrites that statement's wording and does not create an award | TESTED |
| AC-11 | Every gate passes after Stage 5 | `npm run typecheck`; `npm run lint`; `npm run format:check`; `npm run test:unit`; `npm run test:db`; `npm run build`; `npx playwright test` | unit 674/674 (65 files); database 498/498 (45 files); build succeeded; 126 browser journeys passed; migrations 31/31 applied | VERIFIED |

### Limitations recorded, not fixed

| ID | Limitation | Why it is not a defect |
|---|---|---|
| AC-L1 | The second-person rule is enforced on the publisher, not on the verifying session | A reviewer who verified and later publishes under a different account is a personnel question, not a data one; the audit trail names both accounts so the pattern is visible |
| AC-L2 | The responsive matrix measures overflow, not legibility | Overflow is mechanical and catches the phone failures that matter most; contrast, zoom and text scaling need a visual pass and a contrast tool (G-05) |
| AC-L3 | Fixture accounts are seeded by a script, not by the product | There is no invitation flow yet (I-07); the script writes only in a scratch database and refuses production |

## §AD — P20: privacy tooling, security audit, accessibility gate and production-gate evidence (2026-12-05, branch `feat/caravan-foundation`)

Scope: close the three gates that stood between the build and a launch decision. Account
holders had no way to obtain or delete their data; the security posture had never been swept
end to end against the running application; and accessibility had been asserted from markup
rather than measured. Nothing was deployed and no provider was contacted.

| ID | Claim | Method | Observed result | Status |
|---|---|---|---|---|
| AD-01 | An account holder can download everything CARAVAN holds about them, and nothing that belongs to someone else | `tests/db/privacy.test.ts` (5 tests); `tests/e2e/privacy.spec.ts` | Export contains account, profile, eligibility answers, assessments, applications and memberships; asserts the absence of password hashes, token digests, storage keys and the second account's rows. A signed-out request is redirected to sign-in by the page and refused `401` by the route | TESTED |
| AD-02 | Erasure removes the account and refuses rather than half-erasing a record that a funding decision or a team depends on | `tests/db/privacy.test.ts`; `tests/e2e/privacy.spec.ts` | Self-service erasure deletes profile, eligibility, assessments, sessions and credentials and tombstones the email; an account that owns an organisation receives `409` with an explanation, is signed in afterwards, and the audit row records the refusal path. `privacy.erasure_completed` records counts | TESTED |
| AD-03 | Every API route either resolves an actor, a service credential or is deliberately public | Route-by-route sweep of `src/app/api/**/route.ts` (88 files) | All private routes resolve an actor or a service credential. Unguarded by design: NextAuth, `/api/health*`, the public catalogue, `/api/v1/plans`, `/api/v1/reference`, `/api/contact` (rate limited) and the two machine endpoints, which check `requireSchedulerCredential` and `requireUltronCredential` before reading | TESTED |
| AD-04 | The browser receives the security headers the policy claims | `curl -D -` against `next start` on the production build | CSP with per-request nonce and `strict-dynamic`, `object-src 'none'`, `frame-ancestors 'none'`, `upgrade-insecure-requests`, HSTS (2 years, preload), `nosniff`, `X-Frame-Options: DENY`, COOP/CORP same-origin, referrer and permissions policies, `x-request-id` | VERIFIED (local production build) |
| AD-05 | Text on the signed-in privacy page meets WCAG AA contrast | `tests/e2e/accessibility-gate.spec.ts` | Measured 2.19:1 on the erasure button (white on `#ff8f8f`). Changed to black text on the same background (≈8.6:1); the test now measures foreground against the nearest painted ancestor for body, muted, gold and danger samples | TESTED (defect fixed) |
| AD-06 | 200% text does not force horizontal scrolling | `tests/e2e/accessibility-gate.spec.ts` | Home page measured 2285 px of scroll width in a 1280 px viewport: the header nav and actions were `whitespace-nowrap`. The header and primary nav now wrap; all three sampled routes measure 1280/1280 | TESTED (defect fixed) |
| AD-07 | The legal drafts describe the build as it is | `src/content/legal.ts`; `tests/e2e/public.spec.ts` | Terms no longer say accounts are unavailable; they state the 18+ requirement, the available features, that upload is disabled and that export and erasure exist. The cookie notice describes the single essential session cookie in the present tense. Draft dates are 2026-12-05 and the browser test accepts any ISO draft date rather than one hardcoded value | TESTED |
| AD-08 | The registration age gate is enforced at the boundary, not only in the form | `POST /api/auth/register` without `ageConfirmed` | `400 BAD_REQUEST` with `ageConfirmed: ["You must confirm you are 18 or over."]`; no account created. Schema, API and browser tests cover it | TESTED |
| AD-09 | Production dependencies carry no known advisories | `npm audit --omit=dev` | 0 vulnerabilities. `npm audit` (all) reports 4 moderate findings in `esbuild` reached through `drizzle-kit`; that chain is a development tool and is not in the production image | TESTED |
| AD-10 | Every gate passes at the end of P20 | `npm run typecheck`; `npm run lint`; `npm run format:check`; `npx vitest run`; `npm run build`; `npx playwright test`; `npm run db:status` | typecheck clean; lint clean; Prettier clean; 1200 tests in 111 files pass; build exit 0; 137 browser journeys pass; migrations 33/33 applied (`UP_TO_DATE`) | VERIFIED (local) |

### Defects found and fixed during this stage

| ID | Defect | Fix |
|---|---|---|
| AD-D1 | The erasure button rendered white on `#ff8f8f` (2.19:1), failing WCAG AA on the most consequential action in the account area | Black text on the danger background, matching the gold button treatment |
| AD-D2 | The header used `whitespace-nowrap` and could not wrap, so 200% text produced 1005 px of horizontal overflow | `flex-wrap` on the header, the desktop block and the primary nav list |
| AD-D3 | Terms said accounts were unavailable and the cookie notice described the session cookie as future work, months after both shipped | Both rewritten to the present state, with the 18+ rule, export and erasure named |
| AD-D4 | A browser test pinned the legal draft date to `2026-12-03`, so a content update failed the suite for the wrong reason | The assertion now accepts an ISO draft date and the pages share `2026-12-05` |

### Limitations recorded, not fixed

| ID | Limitation | Why it is not a defect |
|---|---|---|
| AD-L1 | No screen-reader session (NVDA, VoiceOver) has been run | Automated semantics, contrast, reflow, target size and keyboard operation are covered; a screen-reader pass needs a human and is part of the P19 visual review |
| AD-L2 | Reduced-motion preference is not honoured or tested | The UI has no non-essential animation; the `prefers-reduced-motion` rule is owed with the design consolidation |
| AD-L3 | Erasure of an account with an application, document or organisation is manual | Automating it would break the funding record or the team; the refusal names the operator path and is audited |
| AD-L4 | No step-up authentication for sensitive admin actions | Every privileged action is audited and permission-gated, but a stolen session is enough; tracked as R-99 |
| AD-L5 | Development-only `esbuild` advisories remain | The fix requires downgrading `drizzle-kit` to `0.18.1`, which breaks the migration toolchain; the package is not in the production image |

## §AE — P21: email delivery, shared rate limiting, second-factor enforcement, restore drill and launch runbooks (2026-12-05, branch `feat/caravan-foundation`)

Scope: close the code half of the P21 gate items that fail for reasons inside the repository.
No provider account was created, no managed database was provisioned, nothing was deployed, and no
charge or transfer was attempted. Readiness still reports `NO_GO` for launch.

| ID | Claim | Method | Observed result | Status |
|---|---|---|---|---|
| AE-01 | Transactional email has a real transport, not a placeholder | `tests/unit/email-transport.test.ts` | Resend adapter builds the request with an idempotency key, enforces a timeout, retries only on a retryable status, refuses header-injection characters in recipient and subject before any request is made, and never logs the body | TESTED |
| AE-02 | Every email attempt is recorded without storing the address or body | `tests/db/email-delivery.test.ts` | `email_deliveries` stores provider, template, status, a SHA-256 recipient digest and a short error code; the raw address appears in no column. Migration `0033_p21_delivery_and_replay.sql`; `db:status` reports `UP_TO_DATE` at 34/34 | TESTED |
| AE-03 | A second factor cannot be replayed inside its time window | `tests/db/mfa.test.ts`; `tests/db/mfa-step-up.test.ts` | The matched time step is persisted with the confirmation and the disablement; a second use of the same code inside the window is refused and audited as `mfa.replay_rejected` | TESTED |
| AE-04 | Irreversible reviewer actions require a recent second factor | `tests/db/mfa-step-up.test.ts`; `tests/db/review-authorisation.test.ts` | Publish, withdraw, verify, reject, `source.manage`, `commercial.manage`, `platform.operate` and `data.governance` refuse an unverified or stale step-up; reads and reversible edits still accept a live session | TESTED |
| AE-05 | Enforcement defaults to required in production without locking a keyless deployment out silently | `tests/db/mfa.test.ts`; readiness | `MFA_ENFORCEMENT` unset resolves to `required` under `NODE_ENV=production`; `MFA_ALLOW_UNENROLLED_PRIVILEGED=true` keeps the deployment operable and readiness reports `DEGRADED`, never `READY` | TESTED |
| AE-06 | Rate-limit counters survive a process restart and are shared | `tests/db/rate-limit-postgres.test.ts` | A bucket filled before a restart still counts afterwards; an unreachable store raises `RateLimitStoreUnavailableError` and sensitive buckets fail closed | TESTED |
| AE-07 | A spoofed forwarding header cannot move a caller into another bucket | `tests/unit/rate-limit.test.ts` | `X-Forwarded-For` is read only when `TRUST_PROXY_HEADERS=true`; malformed values are discarded; the stored key is a SHA-256 digest of `bucket:caller` | TESTED |
| AE-08 | An unencrypted database connection blocks the launch decision and is never reported as TLS | `tests/unit/database-transport.test.ts`; `tests/db/readiness.test.ts` | `databaseTransportSecurity()` reports `TLS`, `INSECURE` or `NOT_CONFIGURED` from the URL alone; `databaseTransportAcknowledged()` reports `DATABASE_ALLOW_INSECURE` separately, so a plaintext connection stays `INSECURE` and only stops blocking when acknowledged; readiness exposes both fields | TESTED |
| AE-09 | Traffic readiness and launch readiness are separate decisions | `tests/db/readiness.test.ts` | With a migrated local database the report is `status: READY` while `launch.decision: NO_GO` lists `email`, `mfa` and `scheduler`; the endpoint still answers `200` so a platform health check does not restart a healthy instance over a missing provider | TESTED |
| AE-10 | A restore can be checked without touching the live database | `npm run db:verify-restore` against a local database | Refuses without `RESTORE_DATABASE_URL` and refuses when it equals `DATABASE_URL`; then checks migration count, presence of accounts, per-table row counts, document owner integrity, membership integrity, application integrity and audit continuity. Exit code is non-zero on any failure; an empty database fails by design | TESTED (local database, not a provider restore) |
| AE-11 | The launch runbooks exist and name what they cannot yet prove | `docs/operations/` | Staging deployment, backup and restore, scheduler, incident response, credential rotation and access review, each with a known-gaps section; the readiness gate rows 14–16, 18, 20 and 23 now cite repository evidence instead of "not implemented" | DOCUMENTED |
| AE-12 | Every gate passes at the end of P21 | `npm run format:check`; `npm run lint`; `npx tsc --noEmit`; `npx vitest run`; `npm run build`; `npx playwright test` | Prettier clean; ESLint clean; typecheck clean; 1236 tests in 115 files pass; build exit 0; 137 browser journeys pass | VERIFIED (local) |

### Defects found and fixed during this stage

| ID | Defect | Fix |
|---|---|---|
| AE-D1 | A TOTP code could be replayed within its own 30-second window, so an observed code was worth two authentications | The matched step is stored and compared on the next attempt; both confirmation and disablement refuse a spent code |
| AE-D2 | An unset `MFA_ENFORCEMENT` had a schema default of `optional`, so a production deployment silently ran without a second factor | The default moved into code: `required` in production, `optional` elsewhere, with an explicit escape hatch that is reported as `DEGRADED` |
| AE-D3 | A forwarded client address was trusted unconditionally, so any caller could mint a fresh rate-limit bucket per request | The header is honoured only under `TRUST_PROXY_HEADERS=true`, and only when it is a bare IP |
| AE-D4 | Rate-limit state lived only in process memory, so a restart or a second instance reset every counter | Postgres-backed store with a restart-persistence test and a distinct error when the store is unreachable |
| AE-D5 | Readiness answered `200`/`503` for traffic and had no way to express "serving, but not launchable" | A separate `launch` block with a blocker list; traffic status is unchanged |
| AE-D6 | The restore drill had no executable verification step, so "we can restore" was an untested claim | `scripts/verify-restore.ts`, guarded against the live URL and against an empty database |
| AE-D7 | `DATABASE_ALLOW_INSECURE=true` made readiness report a plaintext local connection as `TLS`, which is the opposite of what the flag means | The acknowledgement is a separate field; the transport is derived from the URL only |

### Limitations recorded, not fixed

| ID | Limitation | Why it is not a defect |
|---|---|---|
| AE-L1 | No email has been delivered to a real inbox | No provider account or verified sending domain exists; the adapter is tested against an injected fetch only |
| AE-L2 | The restore drill has not been run against a provider backup | No managed database exists; the script has only been run locally |
| AE-L3 | `smtp` remains an unimplemented transport | It is reported as incomplete rather than silently accepted; Resend covers the requirement |
| AE-L4 | No scheduler calls `/api/cron/discovery` | Requires a hosting decision and a secret; the route and its authentication are tested |
| AE-L5 | Runbooks are unexercised | Written from the code, not from an incident or a deployment; each says so |
| AE-L6 | `MFA_ALLOW_UNENROLLED_PRIVILEGED` is set in the Playwright production server | Fixture accounts have no authenticator app; it is documented as a migration escape hatch and readiness reports `DEGRADED` while it is on |

## AF — Global platform baseline (Stage 0, 2026-12-05)

Baseline taken on `feat/caravan-foundation` at `48efc0ec2ef28ee93031611b3973b1b816ebc76e`, after the
repository was published to `epejuwon-sketch/Caravan`. Every result below was produced in this
sandbox; none is carried over from an earlier report.

| ID | Check | Command | Outcome |
|---|---|---|---|
| AF-01 | Unit suite | `npm run test:unit` | 67 files, 710 tests passed, 12.89 s |
| AF-02 | Database suite | `npm run test:db` | 48 files, 527 tests passed |
| AF-03 | Migrations from empty | `npm run db:migrate` | 34 applied of 34 expected |
| AF-04 | Migration state | `npm run db:status` | `UP_TO_DATE`, applied 34, expected 34 |
| AF-05 | Production build | `npm run build` | exit 0 |
| AF-06 | Type check | `npm run typecheck` | exit 0 |
| AF-07 | Lint | `npm run lint` | exit 0 |
| AF-08 | Formatting | `npm run format:check` | clean |
| AF-09 | Fixtures | `E2E_FIXTURES_ALLOWED=1 npm run e2e:fixtures` | exit 0 |
| AF-10 | Browser accounts | `npm run e2e:accounts` | three accounts provisioned |
| AF-11 | Browser suite | `npx playwright test` | 137 tests passed, 55.8 s, 13 specs |
| AF-12 | Published tree | `git ls-remote origin` | `main`, `feat/caravan-foundation`, `publish/caravan-funding-platform` all at `48efc0e` |
| AF-13 | Remote content equality | `git ls-tree -r 48efc0e` vs GitHub tree API | 736 blobs, every SHA identical |

### What the first browser run taught

The suite was first run with fixtures only and reported **16 failures, all `page.waitForURL`
timeouts in `tests/e2e/session.ts`**. The accounts that spec signs in with are created by
`npm run e2e:accounts`, not by `e2e:fixtures`. With both run, the same 137 tests pass with zero
failures. Recorded because the failure mode is indistinguishable from an authentication regression.

### Limitations recorded, not fixed

| ID | Limitation | Why it is not a defect |
|---|---|---|
| AF-L1 | The database suite needs a local PostgreSQL that this sandbox did not have | CI provisions one; the gap is developer-environment setup, not application behaviour |
| AF-L2 | Playwright browsers are not preinstalled | `npx playwright install chromium` is required once per machine |
| AF-L3 | No browser test runs against a deployed environment | Nothing is deployed; readiness reports `NO_GO` |
| AF-L4 | The 137 browser tests exercise the current applicant surfaces only | The assistant, funder workspace and uploads do not exist to test |
