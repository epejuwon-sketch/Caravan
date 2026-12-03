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
