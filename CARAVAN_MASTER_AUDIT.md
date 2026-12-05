# CARAVAN — Master Audit

| Field | Value |
|---|---|
| Document | CARAVAN_MASTER_AUDIT.md |
| Programme | Caravan Master Programme — Prompt 01 (Audit & Planning) |
| Audit date | 2026-12-03 |
| Auditor | OpenHands agent |
| Repository | `epejuwon-sketch/Caravan` (public) |
| Branch | `main` |
| Commit | `041943ae7f4ee060ec1ca39ee1985b4d95f97a96` |
| Commit date | 2026-12-03T17:50:51Z |
| Project version | **Unversioned** — no `package.json`, no git tags, no releases |
| Scope | CARAVAN only. E.V. and ULTRON were not modified |
| Stage | Audit and planning only. No implementation, no redesign, no data changes |

---

## 0. Executive summary

**The CARAVAN repository is empty.** It contains exactly one commit, one file (`README.md`, 9 bytes, content `# Caravan`), and no application code of any kind.

Every product capability described in the programme brief — frontend, backend, database, migrations, authentication, organisations, admin, opportunity discovery, verification, search, applications, documents, notifications, subscriptions, payments, marketing, analytics, integrations, background jobs, deployment, tests, accessibility — is **NOT_IMPLEMENTED**, because there is no code in which it could be implemented.

This audit therefore cannot "preserve existing working functionality", "preserve the existing Freebuff programme", or "inspect existing subscription plans and payment infrastructure", because **none of those artifacts exist in this repository**. They are not reported as broken or missing-by-bug; they are reported as **absent**.

Two consequences follow:

1. **No production risk can be assessed at code level**, because there is no code to assess. Repository-level and governance-level findings are recorded in §5 and in `CARAVAN_RISK_REGISTER.md`.
2. The programme must start from a **foundation stage**, not a repair stage. `CARAVAN_IMPLEMENTATION_ROADMAP.md` is a greenfield, sequenced build programme that still honours every constraint in the brief: verification before publication, no live billing without readiness gates, frontend completion confined to its designated stage, and no fabricated metrics.

**Honesty statement.** Nothing in this audit should be read as evidence that any CARAVAN feature works. No integration was exercised, no payment provider was contacted, no charge was initiated, and no user data was read (there is none).

---

## 1. Method and evidence

### 1.1 Commands executed (read-only)

```
git rev-parse --is-shallow-repository   -> true
git branch -a                           -> main; remotes/origin/main
git status --short                      -> (empty)
git log --oneline                       -> 041943a (grafted, HEAD -> main, origin/main) Initial commit
git ls-tree -r --name-only HEAD         -> README.md
git show --stat HEAD                    -> README.md | 1 +
git for-each-ref                        -> refs/heads/main, refs/remotes/origin/HEAD, refs/remotes/origin/main (all 041943a)
git stash list                          -> (empty)
git reflog --all                        -> clone and checkout entries only
git fsck --lost-found                   -> (no dangling objects)
git count-objects -v                    -> in-pack: 3
git ls-remote --heads --tags origin     -> refs/heads/main only; no tags
git remote -v                           -> https://github.com/epejuwon-sketch/Caravan.git
cat README.md                           -> "# Caravan"
```

### 1.2 Remote verification (GitHub REST API)

```
GET /repos/epejuwon-sketch/Caravan
  full_name        epejuwon-sketch/Caravan
  private          false
  fork             false
  size             0            (kilobytes)
  default_branch   main
  created_at       2026-12-03T17:50:50Z
  pushed_at        2026-12-03T17:50:52Z
  language         null
  license          null
  has_wiki         true
  topics           []

GET /repos/epejuwon-sketch/Caravan/commits  -> 1 commit (041943a, "Initial commit")

GET /repos/epejuwon-sketch/Caravan/branches/main/protection -> HTTP 403
  "Resource not accessible by integration"
```

### 1.3 Cross-repository check (boundary respected)

The account has three public repositories: `Caravan` (0 KB), `e.v` (294 KB, JavaScript), `jarvis-pwa` (20 KB, HTML).

- `e.v` was inspected **read-only** through the GitHub API, top-level tree only. It is a separate Node/`.mjs` server project (`server.mjs`, `db.mjs`, `neon.mjs`, `verify.mjs`, `vault.mjs`, `sentinel.mjs`, and others).
- A GitHub code search for `caravan` inside `e.v` returned **`total_count: 0`**.
- **Conclusion:** CARAVAN has no existing implementation hidden in E.V. No file in E.V. or ULTRON was modified.

### 1.4 Evidence standard

Every status in `CARAVAN_CAPABILITY_REGISTER.md` and `CARAVAN_VERIFICATION_LEDGER.md` carries either a command with observed output, or an explicit statement that no evidence exists.

Status vocabulary: `IMPLEMENTED`, `TESTED`, `VERIFIED`, `PARTIALLY_IMPLEMENTED`, `SIMULATED`, `BLOCKED`, `NOT_IMPLEMENTED`.

---

## 2. Repository baseline

### 2.1 Structure

```
/workspace/project/Caravan
├── .git/
└── README.md          (9 bytes: "# Caravan")
```

There is no `src/`, `app/`, `pages/`, `api/`, `server/`, `db/`, `migrations/`, `prisma/`, `public/`, `tests/`, `docs/`, `.github/`, `docker/`, `infra/`, or any configuration file.

### 2.2 Expected artifacts and their presence

| Expected artifact | Present |
|---|---|
| `package.json` / `pyproject.toml` / `go.mod` | No |
| `next.config.*` / `vite.config.*` / server entry point | No |
| Database schema / migrations | No |
| `.env.example` | No |
| `.gitignore` | No |
| `LICENSE` | No |
| `SECURITY.md` | No |
| `CONTRIBUTING.md` / `AGENTS.md` | No |
| `.github/workflows/*` (CI) | No |
| `Dockerfile` / deployment config | No |
| Test framework config and tests | No |
| Any TypeScript / JavaScript / Python source | No |

### 2.3 Git and history

- Shallow clone, 1 grafted commit, 3 objects in total.
- No branches other than `main`; no tags; no stashes; no dangling objects; no reflog history beyond the clone.
- **Implication:** there is no prior work to recover. Any claim that earlier CARAVAN code existed in this repository is unverified and currently unsupported by evidence.

### 2.4 Repository governance (remote)

| Control | State | Evidence |
|---|---|---|
| Visibility | Public | API `private: false` |
| License | None | API `license: null` |
| Branch protection on `main` | UNKNOWN / unverified | API returned 403 with the available token scope; not evidence of absence |
| CI / required checks | None | No `.github/` directory in the tree |
| Secrets scanning / Dependabot | UNKNOWN | API `security_and_analysis: null` |
| CODEOWNERS | None | No file |
| Issue templates / PR template | None | No `.github/` directory |
| Topics / description | Empty | API `topics: []`, `description: null` |

---

## 3. Audit findings by domain

All "No code" findings share one root evidence: `git ls-tree -r HEAD` returns only `README.md`.

| # | Domain | Finding | Status |
|---|---|---|---|
| 1 | Repository structure | Single README, no source tree | NOT_IMPLEMENTED |
| 2 | Branch / Git status | `main` @ `041943a`, clean, 1 commit, shallow | VERIFIED (fact) |
| 3 | Recent commits | 1 ("Initial commit") | VERIFIED (fact) |
| 4 | Frontend architecture | No framework, pages, components or styles | NOT_IMPLEMENTED |
| 5 | Backend architecture | No server, routes, services or runtime | NOT_IMPLEMENTED |
| 6 | Database & migrations | No schema, migration files, ORM or DB config | NOT_IMPLEMENTED |
| 7 | Authentication | No auth library, session handling or credentials | NOT_IMPLEMENTED |
| 8 | Authorisation / RBAC | No roles, policies or guards | NOT_IMPLEMENTED |
| 9 | User profiles | No user model | NOT_IMPLEMENTED |
| 10 | Organisation profiles | No organisation or tenant model | NOT_IMPLEMENTED |
| 11 | Admin functionality | No admin routes, UI or roles | NOT_IMPLEMENTED |
| 12 | Opportunity discovery | No ingestion, source registry or schedulers | NOT_IMPLEMENTED |
| 13 | Opportunity verification | No state machine, reviewer workflow or evidence capture | NOT_IMPLEMENTED |
| 14 | Search & filtering | No search index, query layer or filters | NOT_IMPLEMENTED |
| 15 | Application workflows | No application model, stages or submission flow | NOT_IMPLEMENTED |
| 16 | Document management | No storage, upload validation or signed URLs | NOT_IMPLEMENTED |
| 17 | Notifications | No email/SMS/in-app transport, templates or queue | NOT_IMPLEMENTED |
| 18 | Subscription infrastructure | No plans, entitlements or billing state | NOT_IMPLEMENTED |
| 19 | Payment integrations | No Paystack or Flutterwave code, keys, webhooks or records | NOT_IMPLEMENTED |
| 20 | Marketing infrastructure | No landing pages, SEO or campaign tooling | NOT_IMPLEMENTED |
| 21 | Analytics | No analytics SDK, event schema or consent gate | NOT_IMPLEMENTED |
| 22 | External integrations | None | NOT_IMPLEMENTED |
| 23 | API routes | None | NOT_IMPLEMENTED |
| 24 | Background jobs | No cron, queue or worker | NOT_IMPLEMENTED |
| 25 | Deployment configuration | No CI, Dockerfile, hosting config or env contract | NOT_IMPLEMENTED |
| 26 | Tests & coverage | No runner, no tests, 0% coverage of 0 lines | NOT_IMPLEMENTED |
| 27 | Security controls | No application controls exist; governance gaps in §5 | NOT_IMPLEMENTED |
| 28 | Accessibility / responsive | No UI to assess | NOT_IMPLEMENTED |

### 3.1 Unfinished, duplicated, disconnected, simulated, broken, unverified

| Category | Count | Detail |
|---|---|---|
| Unfinished | 0 | Nothing exists to be unfinished |
| Duplicated | 0 | Nothing exists to be duplicated |
| Disconnected | 0 | Nothing exists to be disconnected |
| Simulated | 0 | No mock data, stub integrations or fake metrics present |
| Broken | 0 | Nothing to break |
| Unverified claims | All product claims in the brief | No artifact supports any of them |

**Important:** because there is no simulated or stub payment code, there is also **no risk of accidental live charging from existing code**. That risk becomes real only once payment code is written; controls are specified in §6 and roadmap P14.

---

## 4. Opportunity data integrity — required design (nothing implemented)

No opportunity model exists. The brief's required field set is adopted as the canonical contract for the future `opportunities` domain, recorded here so implementation cannot drift.

### 4.1 Required fields (target contract)

| Field | Type / notes |
|---|---|
| Unique identifier | UUID v7 (time-ordered) primary key plus human-readable slug |
| Opportunity title | Text, required |
| Funding organisation | FK to `funders` (name, type, country, website) |
| Official source URL | URL, required, resolving to the funder's own domain or an official programme page |
| Geographic eligibility | Structured ISO 3166 country/region codes, not free text |
| Applicant eligibility | Structured rules (entity type, size, sector, turnover, age, registration) plus verbatim eligibility text |
| Funding amount / structure | Min/max amount or structured description, plus verbatim text |
| Currency | ISO 4217 code |
| Opening date | Date, nullable |
| Closing date | Date, required for `PUBLISHED` unless explicitly rolling |
| Application requirements | Ordered list |
| Required documents | List of document types (drives readiness checklist) |
| Application instructions | Text plus official apply URL |
| Source evidence | Immutable snapshot: URL, fetched-at, content hash, archived copy reference, extractor version |
| Last checked date | Timestamp of last successful re-validation |
| Verification status | Enum, see §4.2 |
| Discovery provenance | `MANUAL`, `CURATED_FEED`, `PARTNER_API`, `CRAWLER`, `AI_ASSISTED` plus model/version/confidence where applicable |

### 4.2 Lifecycle state machine

```
DISCOVERED ──► UNDER_REVIEW ──► VERIFIED ──► PUBLISHED ──► EXPIRED
                    │               │            │
                    └──► REJECTED   └──► UNDER_REVIEW      └──► WITHDRAWN
```

Rules to enforce in code and database constraints:

1. `PUBLISHED` requires `VERIFIED`, a named human reviewer, non-empty source evidence, and a `last_checked_at` inside policy.
2. `AI_ASSISTED` discovery can only ever produce `DISCOVERED`. **An AI model must never be able to set `VERIFIED`** — enforced by a database check constraint and an application guard, not by convention.
3. Every transition writes an append-only audit record (actor, from, to, reason, timestamp, evidence hash).
4. Expiry is time-driven and reversible only by re-verification; expired records stay visible in admin and leave public search.
5. Withdrawal requires a reason and preserves history (soft state, never hard delete).

---

## 5. Security and trust

### 5.1 Control-by-control state

There is no application code, so there are no application vulnerabilities to report — and equally, **no security controls exist**.

| Control area | State | Note |
|---|---|---|
| Authentication | NOT_IMPLEMENTED | No auth code or dependency |
| RBAC | NOT_IMPLEMENTED | No roles or policies |
| Admin access control | NOT_IMPLEMENTED | No admin surface |
| Session security | NOT_IMPLEMENTED | No session mechanism |
| Password handling | NOT_IMPLEMENTED | No credential storage |
| Database access control | NOT_IMPLEMENTED | No database |
| File upload validation | NOT_IMPLEMENTED | No upload path |
| Malware / unsafe-file protection | NOT_IMPLEMENTED | No scanning pipeline |
| API security | NOT_IMPLEMENTED | No API |
| Rate limiting | NOT_IMPLEMENTED | No limiter |
| Audit logging | NOT_IMPLEMENTED | No logging layer |
| Personal-data handling | NOT_IMPLEMENTED | No data |
| Consent | NOT_IMPLEMENTED | No consent capture |
| Data retention | NOT_IMPLEMENTED | No policy in code |
| Backup and recovery | NOT_IMPLEMENTED | No database to back up |
| Payment security | NOT_IMPLEMENTED | No payment code, no keys |
| Secret management | NOT_IMPLEMENTED | No `.env`, no secret store, no committed keys |

**No committed secrets were found.** This is a finding, not an assumption: the tree contains one file whose entire content is `# Caravan`. `.env.example` exists only in the separate `e.v` repository, not here.

### 5.2 Repository and governance findings (actionable now)

| ID | Severity | Finding | Required action |
|---|---|---|---|
| SEC-R1 | High | Repository is **public** while it will hold funding-platform code and, eventually, infrastructure hints | Confirm public visibility is intentional; if not, switch to private before code lands |
| SEC-R2 | High | Branch protection could not be verified (API 403) and no required checks exist; direct pushes to `main` are possible | Enable protection: required PR, required checks, linear history, no force-push |
| SEC-R3 | High | Secret-scanning and push-protection state unverified | Enable secret scanning + push protection; add pre-commit scanning |
| SEC-R4 | Medium | No `LICENSE`; IP and reuse terms unclear | Add licence (owner decision) |
| SEC-R5 | Medium | No `SECURITY.md` disclosure policy | Add coordinated-disclosure policy and contact |
| SEC-R6 | Medium | No `.gitignore`; risk of committing `.env`, build output or dumps | Add in the foundation milestone |
| SEC-R7 | Medium | No dependency or code scanning in CI | Add Dependabot plus CodeQL/Trivy |
| SEC-R8 | Medium | No audit-logging standard to inherit | Define append-only audit schema in P04 |

### 5.3 Mandatory security requirements for the build

1. **Tenant isolation:** every document, application and profile row carries an organisation scope; authorisation is enforced server-side on every read and write. Cross-account access must be impossible by construction, not by UI hiding.
2. **Private-by-default storage:** no public bucket for user documents; short-lived signed URLs; per-object ownership checks; MIME sniffing plus extension allow-list; size limits; antivirus scan before availability; images re-encoded.
3. **Payment integrity:** webhook signature verification, idempotency keys, server-side amount verification against the stored plan price, no client-supplied amounts, no card data stored (hosted/iframe flows only).
4. **Session security:** HTTP-only, Secure, SameSite cookies; rotation; short-lived tokens; logout-everywhere; MFA for admins and finance roles.
5. **Abuse controls:** rate limiting on auth, search, upload and webhook endpoints; bot protection on public forms; per-account quotas.
6. **Data protection:** NDPA 2023 obligations for Nigeria and UK GDPR for London expansion; lawful basis recorded per purpose; retention schedule; access and erasure paths; DPIA before processing applicant documents at scale.
7. **Secrets:** environment-managed only; separate test and live provider keys; documented rotation runbook.

### 5.4 External regulatory references (verified)

- **Nigeria:** the NDPC guidance notice on "Registration of Data Controllers and Data Processors of Major Importance" is issued "Pursuant to Sections 5d, 6(c), 44, 45 and 65 of the Nigeria Data Protection Act". Source: https://ndpc.gov.ng/wp-content/uploads/2025/07/Updated-Guidance-Notice-on-Registtration-2024.pdf
- **Nigeria (data-subject rights):** the NDPC lists rights including "Right to be informed … Right to be forgotten … Right to data portability". Source: https://ndpc.gov.ng
- **United Kingdom:** "Under the Data Protection Act 2018 organisations processing personal information are required to pay a data protection fee unless they are exempt." Source: https://ico.org.uk/for-organisations/data-protection-fee/faqs-data-protection-fee-payment-and-online-registration

These are compliance inputs, not evidence that CARAVAN complies. Compliance status today is **NOT_IMPLEMENTED**.

---

## 6. Monetisation audit

### 6.1 Current state

| Item | State | Evidence |
|---|---|---|
| Subscription plans (Free / $19 / $49 / $99 / $249 / Custom) | Not present in repository | No plan model, pricing config or UI |
| Entitlements / feature gating | Not present | — |
| Paystack integration | Not present | No SDK, keys, webhook route |
| Flutterwave integration | Not present | No SDK, keys, webhook route |
| Billing records / invoices / receipts | Not present | — |
| Operating mode (sandbox vs live) | Not applicable | No code path could contact a provider |

The price points in the brief are **intentions, not decisions**. They are not encoded anywhere and must not be treated as final.

### 6.2 Provider operating modes (verified facts that shape the build)

- **Paystack:** "Each environment has its own set of public and secret keys. Test keys are prefixed with `pk_test_` and `sk_test_`, while live keys are prefixed with `pk_live_` and `sk_live_`." Also: "Don't commit your secret keys to git, or use them in client-side code." Source: https://paystack.com/docs/api/authentication
- **Paystack:** "Test mode: For development and quality assurance. Transactions and API calls here don't involve real money." Source: https://paystack.com/docs/api/authentication
- **Flutterwave:** "**Test Mode**: This mode does not require the use of real money and designed exclusively for testing purposes." and "**Live Mode**: This mode is the production environment where real money, real transactions, and real operations take place." Source: https://developer.flutterwave.com/v3.0.0/docs/authentication
- **Flutterwave:** "Your secret key can perform any actions on your Flutterwave account without restriction. To authorize API calls from your server, pass your secret key as a bearer token." Source: https://developer.flutterwave.com/v3.0.0/docs/authentication

### 6.3 Rules adopted for the programme

1. Only **test/sandbox keys** may exist in any environment until the P21 go-live gate is signed off with legal and provider readiness confirmed.
2. The application must **detect and display** its payment mode (from key prefix and explicit config), and must refuse to start in production if live keys are present without `BILLING_LIVE_ENABLED=true` plus a recorded approval.
3. No charge, transfer, refund or subscription creation is to be executed by any automated agent step. Payment flows are tested with provider test cards only.
4. Pricing is configuration, not code: versioned plan prices, currency per market (NGN for Nigeria, GBP for the UK), and a change history.

---

## 7. Administration

No admin functionality exists. The brief's target set is recorded as the P15 specification:

| Admin capability | Target requirement |
|---|---|
| Opportunity management | Create/edit/archive; enforce state machine; bulk actions; preview before publish |
| Source verification | Source registry with domain allow-list, fetch health, last-checked, evidence snapshots |
| User & organisation management | Search, view, suspend, role changes — all audited; no silent impersonation |
| Application readiness oversight | Readiness scores, blockers, stale applications, support notes |
| Subscription management | Plan assignment, entitlement overrides, refund markers (no money movement from the app) |
| Marketing oversight | Campaign and content management, UTM registry, no fabricated performance claims |
| Audit logs | Append-only, filterable by actor/entity/action, exportable, tamper-evident |
| Geographic expansion controls | Per-market enable/disable, currency, eligibility rules, regulatory checklist |
| Platform configuration | Feature flags, limits, retention windows, provider mode |
| Security monitoring | Failed-login and rate-limit signals, suspicious uploads, webhook signature failures |

Cross-cutting requirements: least privilege, separate admin roles, mandatory MFA, step-up confirmation for destructive actions, and an audit record for every state-changing admin action.

---

## 8. Architecture recommendation (decision pending owner approval)

There is no existing architecture to preserve, so the programme must choose one. The recommendation is deliberately conventional, because the risk in this product is data integrity and trust, not novel engineering.

**ADR-001 (proposed):** a single TypeScript monolith.

- **Framework:** Next.js (App Router) + TypeScript — one deployable unit for marketing pages, authenticated app, admin console and API routes.
- **Database:** managed PostgreSQL (e.g. Neon — consistent with the owner's existing Node/Neon work in `e.v`).
- **Data access:** Drizzle ORM with checked-in SQL migrations and a documented workflow.
- **Auth:** Auth.js with email magic link plus passkeys/OAuth; database sessions; RBAC via a `memberships` table (user ↔ organisation ↔ role).
- **UI:** Tailwind CSS plus a headless component library and a small internal design-token layer.
- **Storage:** private S3-compatible bucket, signed URLs, AV scanning worker.
- **Jobs:** queue plus scheduled jobs (expiry, source re-checks, reminders).
- **Email:** transactional provider with template versioning and a suppression list.
- **Observability:** structured logs, error tracking, uptime checks, consent-gated product analytics.
- **Hosting:** managed platform with preview environments per pull request.

**Rationale:** it matches the owner's demonstrated stack, keeps operational surface small, and supports the two hard requirements — strict tenant isolation and an auditable verification workflow — without distributed-systems complexity.

**Alternatives considered:** (a) separate React SPA plus Node API — more moving parts, no benefit at this scale; (b) Laravel/Django — viable but fragments the owner's JavaScript capability; (c) function-per-route serverless — poor fit for long-running verification jobs.

**Status: PROPOSED — requires explicit approval before P02.** No architecture was changed, because none existed.

---

## 9. Test results and deployment status

### 9.1 Tests

| Item | Result |
|---|---|
| Test frameworks present | None |
| Test files | None |
| Tests executed | 0 |
| Coverage | 0% (no source lines exist) |
| Lint / typecheck | Not configured |
| Build | Not possible — no build system |

**Interpretation:** the absence of failing tests is not a pass. There is nothing to test. No claim of production readiness can be derived from this audit, and none is made.

### 9.2 Deployment

| Item | State |
|---|---|
| CI/CD pipeline | None |
| Environments (dev/staging/prod) | None |
| Hosting configuration | None |
| Infrastructure as code | None |
| Domain / DNS configuration in repo | None |
| Observability / alerting | None |
| Backups / DR plan | None |
| Rollback procedure | None |

Deployment status: **NOT_DEPLOYED — no deployable artifact exists.**

---

## 10. Defects, unknowns and blockers

### 10.1 Defects

No software defects can be reported, because there is no software. The only defects are repository-hygiene items SEC-R1 … SEC-R8 in §5.2.

### 10.2 Unverified claims from the brief

| Claim in brief | Audit finding |
|---|---|
| "Preserve existing working functionality" | No functionality exists to preserve |
| "Preserve the existing CARAVAN Freebuff programme" | No such programme in this repository; no reference in `e.v` either (code search: 0 hits). **Needs the source document from the owner.** |
| "Inspect existing subscription plans and payment infrastructure" | None exist |
| "Inspect the existing admin functionality" | None exists |
| "Do not move major frontend consolidation ahead of the designated frontend completion stage" | No frontend exists; the roadmap still places frontend completion at P19 |

### 10.3 Blockers requiring owner input before P02

| ID | Blocker | Why it blocks |
|---|---|---|
| B1 | Approve or reject ADR-001 (stack choice) | Every later milestone depends on it |
| B2 | Supply the Freebuff programme specification, if it exists | Cannot preserve what cannot be located |
| B3 | Confirm repository visibility (public vs private) | Security and IP exposure |
| B4 | Confirm licence choice | Legal reuse terms |
| B5 | Confirm market order and currencies (NGN first, GBP later) | Affects schema, pricing, compliance |
| B6 | Confirm data-protection posture: NDPC registration entity, DPO, DPIA timing | Affects document-handling design |
| B7 | Provide hosting and provider accounts (hosting, Postgres, storage, email, Paystack/Flutterwave **test** accounts) | Needed for staging; test-mode keys only |
| B8 | Confirm whether AI-assisted discovery is in scope for v1 | Affects verification guardrails and cost model |

---

## 11. Final report (as required)

| Item | Value |
|---|---|
| **Current project version** | Unversioned. No `package.json`, tags or releases. Treat as `0.0.0-pre-foundation`. |
| **Branch and commit** | `main` @ `041943ae7f4ee060ec1ca39ee1985b4d95f97a96` ("Initial commit", 2026-12-03T17:50:51Z), shallow clone |
| **Existing architecture** | None — no frontend, backend, database or infrastructure |
| **Existing capabilities** | None beyond a 9-byte README |
| **Database and migration status** | No database, no schema, no migrations |
| **API and integration inventory** | Zero routes, zero integrations |
| **Security findings** | No application code, therefore no application vulnerabilities; 8 repository/governance findings (SEC-R1…R8), 2 High (public repository, unverified branch protection) |
| **Test results** | No test framework; 0 tests; 0% coverage of 0 lines. Not a pass. |
| **Deployment status** | Not deployed; no deployable artifact, no CI, no environments |
| **Outstanding defects** | None in code (no code); hygiene defects in §5.2; 8 owner blockers in §10.3 |
| **Recommended sequence** | P02 foundation → P03 shell → P04 data model → P05 auth/RBAC → P06 opportunity registry → P07 discovery → P08 verification → P09 search → P10 readiness → P11 applications/documents → P12 notifications → P13 entitlements → P14 payments (sandbox) → P15 admin → P16 marketing/analytics → P17 security/compliance → P18 reliability → P19 frontend completion → P20 expansion → P21 launch gate |
| **Exact first implementation milestone** | **P02 — Foundation & Governance.** A running, preview-deployed Next.js TypeScript skeleton with health endpoint, Postgres connection, Drizzle migration harness (one empty baseline migration), CI (lint, typecheck, unit test, build), branch protection, secret scanning, `.gitignore`, `SECURITY.md`, `LICENSE`, ADR folder and `.env.example`. Exit criteria: CI green on a PR; preview deployment reachable; `GET /api/health` reports database connectivity; no secret committed; `main` protected. |

---

## 12. Document set

| Document | Purpose |
|---|---|
| `CARAVAN_MASTER_AUDIT.md` | This audit: baseline, findings, evidence, final report |
| `CARAVAN_CAPABILITY_REGISTER.md` | Every capability, its true status, its target milestone |
| `CARAVAN_VERIFICATION_LEDGER.md` | Evidence log: claim → command → observed result → status |
| `CARAVAN_RISK_REGISTER.md` | Risks with severity, likelihood, mitigation, owner |
| `CARAVAN_IMPLEMENTATION_ROADMAP.md` | Sequenced prompts P02–P21 with all twelve required fields |

All five documents derive from the same evidence set and must be updated together when the baseline changes.

---

## 13. P02 update — foundation build (2026-12-03)

This section records what changed after the baseline audit. It does not replace the audit; it
supersedes only the statements it explicitly names. Full evidence is in
`CARAVAN_VERIFICATION_LEDGER.md` §G.

### 13.1 What now exists

| Area | State | Evidence |
|---|---|---|
| Framework | Next.js 16.5.0 (App Router), React 19.3.1, TypeScript 5.9 strict (`exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`) | `npm run build`, `tsc --noEmit` |
| Styling | Tailwind CSS 4 with CSS custom properties; functional shell only | `src/app/globals.css`, E2E layout tests |
| Configuration | Single declarative spec with REQUIRED / PRODUCTION_REQUIRED / OPTIONAL / DEVELOPMENT_ONLY / TEST_ONLY; blank treated as missing; values never printed | `src/modules/config/env-spec.ts`, 14 unit tests |
| Database | PostgreSQL 17 via postgres.js + Drizzle 0.45; pooled singleton; error mapping over the cause chain; transaction helper | `src/modules/database/*`, 26 database tests |
| Migrations | One baseline migration creating `schema_metadata` and `schema_metadata_history` with format/blank CHECKs, cascade FK and an index; production guarded by `ALLOW_PROD_MIGRATION` | `drizzle/0000_foundation.sql`, migration tests on a disposable database |
| Health | `GET /api/health` liveness (no database access) and `GET /api/health/ready` readiness with per-subsystem states and 200/503 | 4 unit/API tests, 9 database-backed tests, E2E |
| Auth | Auth.js boundary only; no provider, no session, no login; `/api/auth/*` returns 503 `NOT_CONFIGURED` | 4 API tests, E2E |
| Payments | Mode detection (test/live/mixed/unknown) and a safety gate that treats live keys as unsafe unless `BILLING_LIVE_ENABLED=true`; no charge path | 13 unit tests |
| Security headers | Nonce-based CSP, `strict-dynamic`, `object-src 'none'`, `frame-ancestors 'none'`, HSTS in production, `nosniff`, `X-Frame-Options: DENY`, referrer and permissions policy, `x-powered-by` removed | unit + E2E header assertions |
| Observability | JSON logs with redaction, request IDs propagated from proxy to handlers | 9 redaction tests, 5 request-id tests |
| Tooling | ESLint 10 flat config, Prettier 3, Vitest 5 (unit + db projects), Playwright 1.65, Drizzle Kit, tsx scripts | `npm run verify`, `npm run test:db`, `npm run test:e2e` |
| Governance | `SECURITY.md`, `CONTRIBUTING.md`, `docs/ENGINEERING_GOVERNANCE.md`, ADR-001, `.env.example`, `.gitignore`, Dependabot, CI and security workflows | repository review; CI not yet executed |

### 13.2 Test results now

| Check | Result |
|---|---|
| Formatting | Pass |
| Lint | Pass, 0 problems |
| Typecheck | Pass |
| Unit + API tests | 116 passed in 16 files (12 files / 90 tests in the unit project) |
| Database integration tests | 26 passed in 4 files |
| Production build | Pass |
| Browser tests | 18 passed (Chromium) against the production build |
| `npm audit --omit=dev` | 0 vulnerabilities |

Defects found and fixed during this stage are recorded as G-D1…G-D4 in the ledger. They include a
real migration-status bug (`3F000` not treated as "never migrated") and Drizzle's error wrapping
hiding PostgreSQL codes from the mapper — both would have caused false failure signals later.

### 13.3 What has not changed

- **No deployment exists.** No hosting account, preview environment, staging or production. The
  application has only been run locally.
- **No user data, accounts, organisations, opportunities, applications, documents or payments.**
- **No branch protection or repository settings verification.** Those remain owner actions.
- **No verified capability.** Every status in the register is at most TESTED; VERIFIED requires an
  exercised deployment.

### 13.4 Security findings update

| Baseline finding | Now |
|---|---|
| No security headers or CSP | Implemented and tested; `style-src 'unsafe-inline'` remains as a documented gap |
| No error hygiene | Generic 500 body, stack traces server-side only, tested |
| No secret redaction | Implemented and tested |
| No rate limiting | Library exists and is tested, but is **not wired** to any route; no mutating route exists yet |
| No auth | Unchanged by design; the boundary fails closed |
| No audit log | Unchanged; P15 |
| No backups | Unchanged; P17/P21 |
| No upload validation | Unchanged; no upload path exists |

### 13.5 Outstanding defects and gaps

1. CI workflows have never run on GitHub. The first push must be observed before F-03 leaves
   IMPLEMENTED.
2. No deployment target, so readiness and headers are verified only locally.
3. `style-src 'unsafe-inline'` weakens the CSP's style protection (P17).
4. The rate limiter is unused (P17).
5. `AUTH_URL` and `AUTH_TRUST_HOST` are declared but only exercised by unit-level configuration
   checks; no real Auth.js flow has run (P05).
6. Migration naming is manual: a generated file was renamed and the journal tag updated by hand.
   This is documented in `docs/DEVELOPMENT.md` and should be scripted if it becomes error-prone.


---

## 14. P03 update — public platform (2026-12-03, branch `p03-public-platform`)

### 14.1 What changed

The public website now exists on top of the P02 foundation. Eleven routes render server-side and are
covered by 41 browser tests:

- Homepage with positioning, seven applicant pathways, the seven-step journey (six steps marked
  planned), trust rules and FAQs.
- About and how-it-works pages describing the verification standard and the opportunity lifecycle.
- Who-we-serve index and seven pathway pages (`/for-individuals` … `/for-organisations`).
- Opportunities index with category filters and an honest empty state; the catalogue is empty
  because P06 has not shipped.
- Contact page and `POST /api/contact` with shared Zod validation, per-field errors, honeypot,
  origin check, 16 KB body limit and a per-address rate limit. Delivery is not configured and the
  endpoint returns `503 NOT_CONFIGURED` with "Nothing was sent or stored".
- Preliminary privacy, cookie and terms drafts, labelled as drafts with a draft date.
- SEO surfaces: canonical metadata, Open Graph and Twitter metadata, generated 1200×630 image,
  sitemap, robots, `noindex` on `/status`.

### 14.2 Defects found and fixed

1. **CSP nonce never reached script tags in production.** Static prerendering cannot receive a
   per-request nonce, so `strict-dynamic` blocked every script and client components never
   hydrated. All pages now render dynamically. Trade-off: no HTML caching; revisit at P19.
2. **`for-[slug]` was a static segment.** All seven pathway URLs returned 404. Replaced with seven
   explicit routes sharing one component.
3. **Page metadata replaced inherited Open Graph data**, dropping `og:image` on every page except
   the homepage. `pageMetadata()` now sets the image explicitly.

### 14.3 Evidence summary

| Suite | Result |
|---|---|
| `npm run test:unit` | 16 files, 132 tests passed |
| `npm run test:db` | 4 files, 26 tests passed |
| `npx playwright test` | 41 tests passed against a production build |
| `npm run verify` | format, lint, typecheck, unit tests and build clean |

Full rows: `CARAVAN_VERIFICATION_LEDGER.md` §H.

### 14.4 Outstanding gaps

1. Nothing is deployed; every "verified" claim is local-only.
2. Contact delivery is absent by design; it must be wired before the contact form is described as a
   working channel.
3. WCAG 2.2 AA conformance, screen-reader passes, contrast and zoom are untested (P19).
4. All pages are dynamic, which removes edge caching until P19 revisits the CSP strategy.
5. The rate limiter is in-memory and per-process (P18).
6. Legal drafts require review before launch (P17/P21).

## 15. P04 update — core data model (2026-12-03, branch `p04-core-data-model`)

### 15.1 What changed

The database now models the product's domain instead of a single metadata table.

- **30 tables, 21 enums.** Geography (`currencies`, `countries`, `administrative_regions`,
  `cities`), reviewed vocabularies (applicant types, organisation types, provider types, business
  stages, sectors, document categories, funding categories), identity (`users`,
  `applicant_profiles`, `applicant_profile_categories`), organisations
  (`organisations`, `organisation_memberships`), providers, opportunities
  (`opportunities`, `opportunity_categories`, `opportunity_countries`,
  `opportunity_status_history`), evidence (`opportunity_sources`,
  `opportunity_source_checks`), eligibility (`eligibility_criteria`), document metadata,
  applications (`applications`, `application_status_history`) and `audit_events`.
- **Integrity enforced in PostgreSQL.** Check constraints cover email normalisation, money
  ordering and currency presence, date ordering, published/archived timestamps, single document and
  application ownership, and eligibility payload/type agreement. Partial unique indexes enforce one
  active owner per organisation and one application per owner per opportunity.
- **Publication guard.** A trigger refuses `published` unless `published_at` is set and an accepted
  source row exists. A check constraint refuses `verified`/`published` history rows written by a
  non-human actor. An automated pipeline can therefore produce drafts and pending evidence, never a
  published opportunity.
- **Append-only history.** `audit_events`, `opportunity_status_history`,
  `application_status_history` and `opportunity_source_checks` reject `UPDATE`/`DELETE`.
- **Typed repositories.** `src/modules/database/repositories/*` — plain functions that take the
  database as their first argument, so they can be pointed at a temporary database.
- **Idempotent reference seed.** `npm run db:seed` writes 4 currencies, 2 countries, 41 regions and
  67 vocabulary rows. It writes no users, organisations, providers, opportunities or applications.

Deliberately not built: authentication and session tables (P05), commerce tables (P13/P14 — no
approved prices), notification and consent tables (P12/P17), file storage and scanning (P11), and
any admin UI or API route.

### 15.2 Defects found and fixed

1. **`administrative_regions.kind` was too narrow.** `varchar(24)` could not hold
   `federal_capital_territory` (25 characters), so seeding the FCT failed with SQLSTATE `22001`.
   Widened to `varchar(32)` in the schema and the generated migration before any commit.
2. **Trigger messages were hidden by the Drizzle wrapper.** Tests asserted the wrapper text rather
   than the raised message; assertions now read `error.cause.message`.
3. **Test data leaked between suites.** `cities` was missing from the truncate list, so a city
   created by the repository suite failed the schema suite. Fixed in both files.

### 15.3 Evidence summary

| Suite | Result |
|---|---|
| `npm run test:db` | 6 files, 73 tests passed (47 new: schema 21, repositories 26) |
| `npm run test:unit` | 17 files, 138 tests passed |
| `npx playwright test` | 41 tests passed against a production build |
| `npm run db:migrate` | `0000` + `0001` applied to the existing local database: 2/2, `UP_TO_DATE` |
| `npm run db:seed` (twice) | Stable counts: 2 countries, 41 regions, 11 funding categories, 0 users |
| `npm run verify` | format, lint, typecheck, unit tests and build clean |

Full rows: `CARAVAN_VERIFICATION_LEDGER.md` §I. Schema reference: `docs/DATA_MODEL.md`.

### 15.4 Outstanding gaps and deliberate deviations

1. Nothing is deployed; every "verified" claim is local-only, and the push to `origin` is still
   rejected with `403`.
2. No down migration exists. The roadmap's "roll back" criterion is met by restore-from-backup, not
   by a tested down script. Recorded as a deviation, not a success.
3. No authentication, so no tenant boundary is exercised end to end. Repository ownership filters
   are tested, but nothing derives an actor from a session (P05).
4. No row-level security. Authorisation will be application-layer until P17 decides otherwise.
5. The lifecycle is enforced but not authorised: the database records who acted, it does not check
   whether they were allowed to (P05/P06).
6. Document bytes, upload endpoints, MIME allow-listing and malware scanning do not exist (P11).
7. Commerce tables are absent because no pricing was approved. The previously discussed
   $19/$49/$99/$249 tiers remain unapproved and are not encoded anywhere.

## 16. P06-1 update — security and regression audit (2026-12-03, branch `p06-opportunity-registry`)

This stage added no feature. It asked one question of the Prompt 06 registry: can its records, its
evidence or its reviewer attribution be driven or read from outside the process boundary, and does the
suite still pass? The answer, after five fixes, is that the registry fails closed on every path
tested; the operator surface that would use it does not exist yet, which is now the largest gap.

### 16.1 What was inspected

`src/modules/auth/{access,actor,index,handlers,service,store,password,policy}.ts`;
`src/modules/database/repositories/{opportunities,providers,evidence,documents}.ts`;
`src/modules/opportunities/{service,validation}.ts`; `src/app/opportunities/page.tsx`;
`src/lib/{rate-limit,csp,version,logger}.ts`; `src/proxy.ts`; `src/modules/config/payments.ts`;
`src/modules/health/service.ts`; `src/app/api/{health,contact}/*`; `src/app/sitemap.ts`;
`.github/workflows/*`; `tests/db/*`; `tests/e2e/*`.

### 16.2 Defects found and fixed

| ID | Defect | Severity | Fix | Probe |
|---|---|---|---|---|
| D-1 | Source acceptance recorded any UUID as the human reviewer — nonexistent, suspended or never-verified accounts included — so the verification audit trail could be fiction | High | `requireEligibleReviewer` runs inside the accepting transaction | `tests/db/security-audit.test.ts` — unknown, deleted, suspended → `NOT_FOUND`; unverified → `BAD_REQUEST` |
| D-2 | Evidence rows, including the reviewer id and review note, were readable by any signed-in actor once the opportunity was published | High | Evidence reads require an internal context at every status; the public page uses a four-field source projection | Probe asserts an actor gets `NOT_FOUND`; public detail still renders sources with check dates |
| D-3 | A system context was forgeable: `{kind:"system",purpose:"admin_console"}` in a JSON body satisfied `isSystemContext` | High (latent — no route accepts a context yet) | `SystemContext` carries a `Symbol.for("caravan.system-context")` brand | JSON round-trip probe refused with `NOT_FOUND` |
| D-4 | New opportunities could be attributed to an archived funding provider | Medium | `requireActiveProvider` in `createOpportunity` | `CONFLICT` probe |
| D-5 | Reactivation left a stale `archived_at`; archiving twice rewrote the timestamp | Low | Clear on reactivation; `coalesce(archived_at, now())` on repeat archive | Two probes |

Three failures existed at the start of the stage and were test defects, not product defects: reviewer
fixtures used unverified accounts, an unknown provider id was asserted as Postgres `23503` instead of
the typed `NOT_FOUND`, and the health test bypassed the validating env module. All three were
corrected.

### 16.3 Findings recorded but not fixed

| ID | Finding | Milestone |
|---|---|---|
| N-1 | The rate limiter is in-memory, per process, and wired only to the contact route | P17 |
| N-2 | No admin role, grant or route: the registry is callable only from server code | P15 |
| N-3 | Discovery provenance is recorded but not produced — no crawler, ingester or dedupe | P07 |
| N-4 | `withdrawn` is not a lifecycle state; a cancelled opportunity can only be archived | P08 |
| N-5 | `last_checked_at` is never refreshed, so a published record can show a stale check date | P08 |
| N-6 | No upload endpoint, MIME allow-list, size limit or malware scanning; documents are metadata only | P11 |
| N-7 | `/status` publishes readiness detail, including which variable is missing, to anonymous callers | P17 |
| N-8 | A failed catalogue read returns an empty result set; the page shows an explicit unavailable callout, but monitoring should alert on the log event | P18 |
| N-9 | Audit events are written after the domain transaction commits, so a crash can leave a change without its audit row; the changed rows carry their own actor, so the trail is reconstructable | P17 |

### 16.4 Verification evidence

| Check | Result |
|---|---|
| `npx prettier --check` | Clean |
| `npx eslint .` | Clean |
| `npx tsc --noEmit` | Clean |
| `npx vitest run --project unit` | 20 files, 187 tests passed |
| `npx vitest run --project db` | 13 files, 183 tests passed (15 are the new security probes) |
| `npx next build` | Compiled successfully |
| `npx playwright test` | 43 tests passed against the production build |
| `npm run db:migrate` | Local `caravan_dev` was two migrations behind (33 of 37 tables); applied to 5/5, `UP_TO_DATE` |

Schema is unchanged at 37 tables and 5 migrations: this stage added no migration. Deployment status is
unchanged — nothing is deployed, and the push to `origin` still returns `403`.

### 16.5 Honest status statement

The registry can be trusted to refuse an unverifiable reviewer, to keep evidence internal, to reject a
forged internal context, and to leave unpublished records invisible. It cannot yet be *operated* by a
human: there is no admin role, no console and no route. Nothing here demonstrates that a real funding
opportunity has been discovered, verified or published — the only published records ever rendered were
synthetic fixtures created for tests and removed afterwards.

### 16.6 Recommended next milestone

P07 (discovery, ingestion and provenance), with one dependency to respect: the ingest path must write
drafts only and record discovery channel, run id and fetch time, and it must not be given a path that
satisfies the reviewer requirement. P15 (admin console) remains the gate before any real curator can
work, so P07 output will sit in `draft`/`pending_review` until then.

## 17. P07 update — discovery, ingestion and provenance (2026-12-03, branch `p07-discovery-ingestion`)

This stage built the engine that turns a registered funder page into a draft opportunity, and nothing
beyond that. The design question was not "can it fetch a page" but "what is the most it may do with
what it read". The answer is: create a candidate, a draft, a pending source and pending claims, and
nothing else. Every capability that would turn a heuristic into a public claim is denied to the
discovery context and asserted by a test.

### 17.1 What was built

- `src/modules/database/schema/discovery.ts` and `drizzle/0005_discovery_engine.sql`: six tables
  (`discovery_sources`, `discovery_candidates`, `discovery_candidate_changes`,
  `discovery_candidate_matches`, `discovery_runs`, `discovery_run_errors`), with append-only triggers
  on the change and error logs, an updated-at trigger, a partial unique index for one live run per
  source, and checks for hashes, statuses, score ranges, allow-lists and URL schemes.
  `drizzle/0006_curated_import.sql` extends the extraction-method check with `curated_import`.
- `src/modules/discovery/retrieval/`: SSRF policy (`assertSafeUrl`, `classifyAddress`,
  `validateHop`), a Node HTTP client that validates and pins every hop, and a fetcher with an
  allow-list, content-type allow-list, robots, bounded retries and content hashing.
- `src/modules/discovery/parsers/`: a bounded XML reader (no DTD, no external entities), an HTML
  reader that discards script/style/template/iframe, and feed/sitemap parsing for RSS, Atom and JSON
  Feed.
- `src/modules/discovery/normalisation/`: text, money (BigInt minor units), date (strict, ambiguity
  rejecting) and vocabulary mapping to the seeded reference slugs.
- `src/modules/discovery/extraction/`: deterministic field extraction with `found`, `ambiguous`,
  `invalid` and `not_stated`, plus injection detection.
- `src/modules/discovery/deduplication/`: Jaccard title similarity, duplicate bands and field-level
  change detection.
- `src/modules/discovery/repositories/`, `ingestion/pipeline.ts`, `import/curated.ts`,
  `scheduling/scheduler.ts`, `services/discovery-service.ts`, `connectors/adapter.ts` and
  `scripts/discovery-run.ts`.

### 17.2 What was deliberately not built

- No admin or reviewer UI. The frontend stays untouched until P08/P15, as the programme requires.
- No admin API. Registration, runs and imports are service and CLI operations, because there is no
  admin role to guard a route.
- No AI extraction, no headless browser, no recursive crawl. Each would add an unverifiable step to a
  path that must remain deterministic and bounded.
- No partner adapter. The interface exists; the agreement and the endpoint do not.
- No live fetch. Discovery is off by default, and every test injects a fetcher.

### 17.3 Verification

`npm run typecheck`, `npm run lint`, `npm run format:check` and `npm run build` are clean. The suites
pass: 284 unit, 214 database and 43 browser tests, of which 97 unit and 31 database tests are new for
discovery. `npm run db:status` reports 7 of 7 migrations applied. Evidence and the deferred findings
are in `CARAVAN_VERIFICATION_LEDGER.md` §N; risks R-101…R-114 were added to the risk register.

### 17.4 What this does not prove

No funder page has been fetched. No opportunity exists in any environment. A successful ingestion test
proves the pipeline handles a fixture; it does not prove that any real source is readable, that its
markup matches the extractor, or that a reviewer would accept the result. That is P08's work, and the
first live source should be treated as a pilot with a human reading every candidate.

## 18. P08 update — human verification, review workflow and lifecycle control (2026-12-03, branch `p08-human-verification`)

### 18.1 What changed

The repository gained the human side of the opportunity pipeline. P07 produced candidates, drafts,
pending sources and pending claims; P08 turns those into decisions.

- **Reviewer authority is a grant, not a role.** `reviewers`, `reviewer_permissions` and an
  append-only `reviewer_events` table. Fifteen permissions. Provisioning is a CLI action
  (`npm run reviewer:provision`) that requires a verified operator and refuses a duplicate grant.
- **Evidence decisions.** A reviewer accepts or rejects a claim with a written reason. A bare URL is
  refused as evidence. Decisions are append-only at the database level.
- **Conflicts.** Two accepted claims for the same kind with different values create a
  `claim_conflicts` row and a task; verification is refused until the conflict is resolved with a
  code and a note.
- **Duplicates.** `confirmed_duplicate` requires a canonical record and merges by archiving the
  duplicate with `merged_into_opportunity_id`. Nothing is deleted and a merged record cannot be
  published.
- **Verification.** A fixed seven-item checklist, stored with the decision. Funder identity,
  programme identity and availability cannot be waived; funding, eligibility, dates and application
  may be waived with a written reason. `availability` may rest on a recent source check with a
  note. Every `satisfied` item must cite an accepted claim of the right kind that belongs to the
  same record.
- **Publication.** A separate permission. Refused unless the record is `verified`, the last
  successful source check is within 60 days, there is no open material change or recheck, and the
  record is not merged.
- **Lifecycle.** `suspended` and `withdrawn` are states. Withdrawal hides a published record from the
  public catalogue and preserves `published_at`; `verified` and `published` are refused to any
  caller that is not a named human.
- **Drift.** `sweepMaterialChanges` classifies changed fields, suspends published records on a
  material change, marks the affected claims `requires_recheck`, opens one task and is idempotent.
  Presentational changes are recorded and ignored. `sweepSourceFreshness` opens recheck and
  source-unavailable tasks and never changes a record's state.
- **UI.** `/review` queue with ten categories and filters; `/review/[subjectType]/[id]` record screen
  with sources, claims, conflicts, duplicates, checklist, publication, lifecycle and history.
  Server actions resolve the actor and delegate to services that enforce the same permissions.

### 18.2 Security findings at P08

| ID | Finding | Severity | State |
|---|---|---|---|
| S-40 | Review pages and services are reachable only with an active grant; a missing grant returns `FORBIDDEN` at the service, not just the page | High | CLOSED (db tests) |
| S-41 | A suspended or revoked reviewer loses access on the next request, not the next sign-in | High | CLOSED (db test) |
| S-42 | Review history cannot be rewritten: triggers reject `UPDATE` and `DELETE` on the four history tables | High | CLOSED (db tests) |
| S-43 | A merged duplicate cannot be published | Medium | CLOSED (db test) |
| S-44 | Provisioning has no HTTP surface; a crafted request cannot grant authority | High | CLOSED (by construction) |
| S-45 | Reviewer offboarding is manual; nothing links HR records to CARAVAN | High | OPEN (R-117, P17) |
| S-46 | No scheduler runs the sweeps, so drift handling depends on a human or a cron | High | OPEN (R-126, P18) |
| S-47 | Publication is a single-person decision | Critical (residual) | OPEN (R-116, product decision, P21) |
| S-48 | The review screen has not had the responsive and accessibility verification pass | Medium | OPEN (R-127, P19) |

### 18.3 Verification

`npm run db:migrate` reports `UP_TO_DATE` with 11 of 11 migrations. `npm run typecheck`,
`npm run lint`, `npm run format:check` and `npm run build` are clean. The suites pass: 302 unit, 251
database and 47 browser tests, of which 18 unit, 37 database and 4 browser tests are new for P08.
Evidence is in `CARAVAN_VERIFICATION_LEDGER.md` §O; risks R-115…R-127 were added to the risk
register; capability rows O-03…O-28 and V-10/D-18 were updated.

### 18.4 What this does not prove

No opportunity exists in any environment. Every verified and published record in these tests is a
synthetic fixture created inside a transaction. P08 proves that the workflow refuses to verify
without evidence and refuses to publish without freshness and a separate permission; it does not
prove that any real funder page will pass review, that reviewers will agree with the checklist, or
that the queue is usable under real volume. The first live source remains a pilot with a person
reading every candidate.

## 19. P09/P10 update — opportunity intelligence, search and eligibility (2026-12-03, branch `feat/caravan-foundation`)

Base commit `786a48a`. This section records only what changed and what the change
proves; sections 1–18 remain the description of everything before it.

### 19.1 What this stage added

| Area | Artefact | Status |
|---|---|---|
| Opportunity intelligence | `financial_instrument` column, `funding_structure` on the opportunity, instrument derivation and consistency checks (`src/modules/opportunities/instrument.ts`) | IMPLEMENTED, TESTED |
| Search | `src/modules/search/{schema,service}.ts` — weighted `search_vector`, keyword/trigram matching, category, instrument, country, applicant-type, sector, amount and closing-date filters, facets, explicit pagination metadata | IMPLEMENTED, TESTED |
| Profiles | `src/modules/profiles/{schema,service}.ts` — individual and organisation profiles, field provenance states (`unknown`/`declared`/`confirmed`/`stale`), immutable version snapshots, completeness | IMPLEMENTED, TESTED |
| Eligibility | `src/modules/assessment/{rules,engine}.ts` — pure rule evaluation, persisted per-criterion results, input hashing, deduplication, `ENGINE_VERSION` | IMPLEMENTED, TESTED |
| Review support | reviewer authorisation (`requireReviewer`) and `src/modules/review/inspection.ts` for a read-only inspection view | IMPLEMENTED, TESTED |
| v1 API | `src/app/api/v1/lib.ts` plus `opportunities`, `opportunities/[slug]`, `reference`, `profiles`, `assessments`, `assessments/[id]`, `review/opportunities/[id]/inspection` | IMPLEMENTED, TESTED |
| Data quality | new codes `published_without_instrument`, `legacy_generic_category`, `duplicate_source_url`; duplicate detection over `coalesce(canonical_url, source_url)` | IMPLEMENTED, TESTED |
| Nigerian funding data | `src/modules/discovery/nigeria-sources.ts` — 10 institutions registered as discovery sources, all `paused`, `reliability: unknown` | IMPLEMENTED, TESTED |
| Catalogue UI | one added filter (`instrument`) on `/opportunities`; no redesign | IMPLEMENTED, NOT browser-verified |
| Migrations | `0011_enum_extensions.sql`, `0012_opportunity_intelligence.sql` | IMPLEMENTED, TESTED |

### 19.2 Data integrity rules now enforced

- An assessment outcome is one of `eligible`, `ineligible`,
  `insufficient_information`, `potentially_eligible`. A mandatory criterion that
  fails cannot be rescued by a preference, and an exclusion inverts a match into
  a failure.
- An assessment stores the profile version it used, so a later profile edit does
  not silently change a past result.
- An opportunity cannot be assessed unless it is `published`; a draft is
  reported as `NOT_FOUND`, not as an empty result.
- `verified` and `published` still require a human actor; the assessment engine
  cannot publish anything. A machine assessment is a *readiness signal*, never a
  verification of the opportunity itself.
- Nigerian sources are seeded inert. Seeding a URL is not verification: no
  crawler runs, no candidate is created, and no opportunity exists as a result of
  this seed.

### 19.3 What remains simulated or absent (unchanged by this stage)

| Capability | Reality | Status |
|---|---|---|
| Subscriptions and plans | No plan table, no entitlement check, no checkout. `src/modules/config/payments.ts` only classifies key prefixes into `TEST`/`LIVE`/`MIXED`. No Paystack or Flutterwave key is present in this environment. | NOT_IMPLEMENTED (mode detection only) |
| Payments | No initialisation call, no webhook endpoint, no reconciliation, no refunds. | NOT_IMPLEMENTED |
| Application workflow | No application record, no stage tracker, no submission. | NOT_IMPLEMENTED |
| Document management | `accounts` lists document rows with an `uploadStatus`, but no upload endpoint, no storage driver and no malware scan. `/status` reports "Document storage is not enabled in this stage." | PARTIALLY_IMPLEMENTED |
| Notifications | No notification module, no email for review work or deadlines. | NOT_IMPLEMENTED |
| Analytics | No product analytics, no consent-gated instrumentation. | NOT_IMPLEMENTED |
| Admin console | Review queue at `/review` exists; there is no `/admin` surface for opportunities, users, sources or configuration. Reviewer provisioning is a CLI. | PARTIALLY_IMPLEMENTED |
| Scheduler | Discovery runs and change sweeps exist as callable functions; nothing schedules them. | PARTIALLY_IMPLEMENTED |
| Marketing/SEO | Public pages, `sitemap.ts`, `robots.ts`, Open Graph image exist. | IMPLEMENTED, not measured |
| Deployment | `.github/workflows/{ci,security}.yml` exist. No Dockerfile, no platform configuration, no staging environment. | PARTIALLY_IMPLEMENTED |

### 19.4 Security findings for this stage

No new high-severity issue was introduced, and the following were checked by test:

- Every v1 write path authenticates before touching the database; the test
  injects a database getter that throws and the request still returns 401.
- Cross-site writes are refused by origin/host comparison.
- Profiles and assessments are scoped to the actor: another user's record is
  reported as `NOT_FOUND`, not `FORBIDDEN`, so existence does not leak.
- Organisation profiles require `organisation:edit`; a `viewer` is refused.
- Search binds every value; a `%` and a quote-based injection attempt are both
  treated as literal text (tested).

Residual issues (unchanged, tracked in the risk register): rate limiting is
process-local, there is no audit event for profile or assessment reads, and the
assessment engine reads criteria that an administrator wrote — a wrong criterion
produces a confidently wrong answer.

### 19.5 Test and build evidence

- `npm run test` → 51 files, 626 tests, all passing.
- `npx tsc --noEmit`, `npm run lint`, `npm run format` → clean.
- `npm run build` → exit 0, seven `/api/v1/*` routes emitted.
- No browser test was run for the new filter; that belongs to P19.

Full evidence rows are in `CARAVAN_VERIFICATION_LEDGER.md` § P (Q-1 … Q-27).

## 20. P11 update — real discovery engine, source governance and provenance (2026-12-03, branch `feat/caravan-foundation`)

### What existed before this stage

P07 built a working ingestion pipeline: fetch, parse, extract, deduplicate,
create a draft candidate, record errors. It was honest but under-governed. A
source could be registered straight into `active`, `reliability` was a free-text
enum with no rationale, health was not tracked, and nothing recorded *why* a
publisher was allowed to be read. The connector behaviour lived in a `switch` on
a string, so adding a source format meant editing the pipeline.

### What changed

| Area | Before | After |
|---|---|---|
| Source lifecycle | `paused` / `active` / `failed` | `discovered → under_review → active → paused / degraded / blocked / retired`, with a legal-transition table and a recorded decision for every move |
| Activation | Any admin update could set `active` | Activation requires `terms_review_status = permitted` **and** `robots_review_status = permitted`; both blockers are named in the error |
| Decision record | None | `discovery_source_reviews`, append-only by trigger: reviewer, decision, reason (≥10 chars), evidence URL, previous and resulting status |
| Reliability | A static enum value | A documented heuristic over eight observed signals, with reasons, limitations and a hard rule that `high` needs a primary source on an official domain |
| Health | Not tracked | `health`, `failure_count`, `consecutive_failures`, `last_error_class`, `last_attempt_at`, `last_success_at`; failures never touch trust or lifecycle |
| Connectors | `switch (source.retrievalMethod)` | `src/modules/discovery/connectors/registry.ts`: descriptors with version, config schema, access policy, capabilities and `available`/`planned` status |
| Provenance | Run id on the candidate | `discovery_runs.connector_id` / `connector_version`, plus evidence-link columns (`discovery_run_id`, `connector_id`, `last_modified_at`) on `opportunity_evidence` |
| Reviewer surface | None for sources | `GET /api/v1/sources`, `/sources/[id]`, `/sources/[id]/health`, `/discovery/executions` (+ POST), `/discovery/executions/[id]`, `/discovery/duplicates`, `/review/opportunities/[id]/evidence`, `/review/opportunities/[id]/changes` |
| Permissions | Review queue and candidate permissions | Added `source.read`, `source.manage`, `discovery.run` |

### The discovery-to-publication boundary, restated with evidence

Automated discovery can still do exactly four things: create a draft candidate,
propose a source, record an unaccepted evidence claim, and record a run. It
cannot accept evidence, verify a record, publish it, or move a source's
lifecycle. `transitionSource` calls `requireSystemContext(context,
["admin_console"])`, so a `discovery`-purpose context is refused — asserted by
R-7. Source activation is a human decision with a written reason, not a side
effect of a successful crawl.

### What remains unproven

- No real Nigerian source has been crawled. The pipeline is proven against
  fixtures, which is not the same thing.
- No source carries a real reliability grade, because no real review history
  exists yet.
- The governance endpoints have no reviewer-authorised browser test; only the
  unauthenticated refusal path is covered at the route layer.
- `json_api` and `partner_feed` connectors are declared and deliberately
  unimplemented.

### Carry-forward item closed

§3.1 (instrument filter never verified in a browser) is closed. Eight Chromium
tests now drive the real page against a real database with labelled fixtures:
isolation per instrument, URL-driven filtering, keyword combination, empty
state, clear-filters, keyboard-only operation and a 375 px viewport. The
fixtures are created by `scripts/e2e-fixtures.ts`, are prefixed `E2E Fixture`,
and the script refuses to run with `NODE_ENV=production` or without an explicit `E2E_FIXTURES_ALLOWED=1` confirmation. CI seeds them with `npm run e2e:fixtures` before the browser job.

## 21. Prompt 10 update — final hardening, security and launch readiness (2026-12-04, branch `feat/caravan-foundation`)

**Scope.** Close the security items P17 assigned to this stage and verify the product in a browser.
No redesign, no architecture change, no data deletion.

**What changed.**

| Area | Change | Evidence |
|------|--------|----------|
| Second factor | TOTP service with ±1 step drift and replay refusal; AES-256-GCM secrets at rest; Argon2 recovery codes shown once; `/account/security` and `/api/v1/account/mfa*` | `tests/unit/totp.test.ts`, `tests/db/mfa.test.ts`, `tests/api/mfa.test.ts` |
| Rate limiting | PostgreSQL store with SHA-256 bucket digests; `RATE_LIMIT_BACKEND`, `RATE_LIMIT_FAIL_MODE`; sensitive buckets fail closed | `tests/db/rate-limit-postgres.test.ts`, `tests/unit/rate-limit-policies.test.ts` |
| Retention | Dry-run by default, explicit execution, one `retention_runs` row per invocation | `tests/db/retention.test.ts`, `scripts/retention-run.ts` |
| Readiness | `rateLimit`, `mfa` and `scheduler` checks with explicit states, surfaced on `/status` | `tests/unit/health.test.ts`, `tests/e2e/security.spec.ts` |
| Documentation | `docs/operations/SECURITY_OPERATIONS.md`; `docs/SECURITY.md` controls and gaps; `.env.example` | files in the tree |
| Tests | The authenticated browser suite now uses a per-account caller bucket so the register limit does not collide between scenarios | `tests/e2e-auth/helpers.ts`; 12/12 passed |

**Database.** 93 public tables, 26 migrations, `npm run db:status` → `UP_TO_DATE`.

**Verification run (local production build).**

| Gate | Result |
|------|--------|
| `vitest --project unit` | 486/486, 49 files |
| `vitest --project db` | 427/427, 37 files |
| `playwright test` | 61 passed |
| `playwright test --config playwright.auth.config.ts` | 12 passed |
| `tsc --noEmit`, `eslint .`, `prettier --check .`, `next build` | exit 0 |

**Environment note.** A shell with `NODE_ENV=development` and a populated `.env.local` makes the
unit project see a real `AUTH_SECRET` and a non-test environment; the unit suite must be run with
`NODE_ENV=test` and without `AUTH_SECRET`/`DATABASE_URL` inherited. This is an operator error, not
a code defect, and is recorded here so the numbers above are reproducible.

**Still not ready for launch.** No hosting, no managed database, no object storage, no email
provider, no scheduler, no enrolled operator MFA, and no real opportunity data. Readiness reports
these as `NOT_CONFIGURED` rather than hiding them.

## 22. Prompt 11 update — global registry, AI review intelligence and live pilot (2026-12-04, branch `feat/caravan-foundation`)

**Scope.** Discovery stops being a Nigerian-only, one-source experiment. The registry gains
international sources, an AI assistant is added behind a reviewer, and the full path is exercised
end to end against a live government publisher.

| Area | State after this stage | Evidence |
|------|------------------------|----------|
| Source registry | 41 sources: 30 `discovered`, 9 `paused`, 2 `active`; NG 10, GB 4, US 4, CA/AU/NZ 2 each, AE/BR/CL/IN/JP/KR/MX/SA/SG 1 each, 8 global | V-01 |
| Reference geography | 15 countries; Nigeria's 41 administrative regions unchanged; no city invented | V-D9, `tests/db/schema.test.ts` |
| AI intelligence | `ai_invocations` / `ai_suggestions`; every claim must quote the document verbatim or is dropped; reviewer-only output | V-02, V-03, V-04 |
| Ingestion robustness | Failed runs recorded with a reason; abandoned runs reclaimed after 30 minutes; second concurrent run refused | V-05 … V-07 |
| Extraction correctness | Label-aware dates, plausible-year bounds, `h1` precedence, constraint-safe slugs, navigation excluded | V-08 … V-12 |
| Live pilot | `find-a-grant-uk`: 5 retrieved, 5 extracted, 3 drafts, 0 failed | V-13 |
| Migration state | 27 migrations applied, 95 public tables, `UP_TO_DATE` | V-02 |
| Tests | unit + API 509/509 (50 files); db 435/435 (38 files); typecheck, lint, format clean | V-14 |

**What the pilot actually produced.** Three `draft` opportunities from a UK government listing,
with provider, canonical source URL, pending source link and per-field evidence claims. They are
not published, not verified, and one pair of drafts still carries a pre-fix closing date (V-L3).

**What is still missing before any of this is a product claim.**

1. 30 of 41 sources cannot run until each has a recorded compliance review (F-03, F-39).
2. Titles keep the publisher's site suffix and some pages still fall back to a banner heading
   (F-37, V-L1, V-L2).
3. The AI path is exercised with an injected analyser only; no live key exists here (F-38, R-178).
4. No scheduler, so nothing polls (F-26, R-175).
5. No human review has been performed on the pilot drafts, so nothing is `VERIFIED`.

**Environment note.** `AUTH_SECRET` exported in the caller's shell made
`tests/api/auth-boundary.test.ts` report 500 instead of 503; the test now clears the variable and
resets the memoised environment, so the suite is reproducible in any shell (V-D8).

## 23. Stage 5 update — funding statements, second-person publication and signed-in browser journeys (2026-12-03, branch `feat/caravan-foundation`, HEAD `fe8bf6b`)

### 23.1 What changed, and what did not

| Area | Finding before this stage | Change | Evidence |
|---|---|---|---|
| Funding amount | A page stating a rate, a pool and a cap produced one "amount" | Statements are stored and rendered separately (migration 0030, `src/modules/opportunities/funding-statements.ts`); the remediation plan reads the same table | Ledger §AC-01, §AC-10 |
| Publication | One reviewer could verify and publish the same record | `SECOND_PERSON_REQUIRED` refusal on publish, surfaced by inspection before submit, both identities in the audit row | Ledger §AC-02, §AC-03 |
| Browser coverage | 67 journeys, all signed out or fixture-driven through the API | 126 journeys including signed-in administration, organisation workspaces, cross-account 404 and a seven-width matrix | Ledger §AC-04…§AC-09 |
| Header layout | Desktop navigation overflowed between 1024 and 1279 px (1142 px inside a 1024 px viewport) | The desktop nav now switches at `xl`; all 49 responsive checks pass | Ledger §AC-08 |
| Refused redirects | `/admin` and `/account` dropped the `?error=` reason | Both pages render the reason as a warning callout | Ledger §AC-05 |

No architecture was replaced, no table was dropped, and no authentication, migration or working
feature was removed.

### 23.2 Final report for this stage

- **Project version.** `0.1.0` (`package.json`). The readiness report serves the same version and
  reports `commit: "unknown"` because no build-time commit variable is set in this environment.
- **Branch and commit.** `feat/caravan-foundation`, HEAD `fe8bf6b` (working tree clean after commit).
- **Existing architecture.** Next.js 16 App Router with React 19 and strict TypeScript; 23 domain
  modules under `src/modules`; PostgreSQL 17 through Drizzle ORM with 31 forward-only migrations;
  Auth.js v5 credentials sessions backed by `auth_sessions`; repository-layer access control where
  every private read takes an `AccessContext`; append-only audit and review tables enforced by
  database triggers. 86 API route handlers, 51 pages.
- **Existing capabilities.** Accounts, sessions, MFA (optional, enforceable), organisations with
  memberships and a workspace UI, opportunity registry with lifecycle state machine, discovery
  (RSS/Atom/JSON Feed/sitemap/HTML) with provenance and draft-only ingestion, human review with
  evidence and checklist, publication, public catalogue with filters, application workspaces with
  document handling, readiness claims, plans and entitlements, provider adapters in test mode,
  administration console, audit trail, AI extraction as a reviewer aid with cost accounting.
- **Database and migration status.** 31 applied of 31 expected (`npm run db:status`); `ready`
  reports `migrations: UP_TO_DATE`.
- **API and integration inventory.** 86 route handlers; integrations are configuration-gated and
  report their own state: payments `NOT_CONFIGURED` (Paystack and Flutterwave adapters are
  test-mode only and refuse live keys by design), storage `NOT_CONFIGURED`, email
  `NOT_CONFIGURED`, rate limiting `NOT_CONFIGURED` (in-memory fallback), MFA `NOT_CONFIGURED`
  (optional), scheduler `NOT_CONFIGURED` (endpoint ready, secret unset). No live provider call was
  made and no charge path exists.
- **Security findings this stage.** No new critical or high finding. The second-person rule
  closes the highest-severity review risk to MITIGATED (R-116). Fixture accounts are fenced by
  `E2E_FIXTURES_ALLOWED=1` and a production refusal, and use only `@caravan.test` addresses.
- **Test results.** Unit 674/674 (65 files), database 498/498 (45 files), browser 126/126 against a
  production build; typecheck, lint and format clean; `npm run build` succeeded.
- **Deployment status.** Not deployed. No hosting, no CI beyond the existing workflows, no
  provisioned secrets. The readiness endpoint answers `READY` because every check needed for the
  current capabilities passes; six optional subsystems are explicitly `NOT_CONFIGURED`.
- **Outstanding defects.** Contrast and screen-reader verification, 200% zoom and reduced motion
  (G-05); no invitation flow (I-07); no scheduled job provisioned (P18); no live AI call, so
  extraction quality is unmeasured (R-205); 30 of 41 sources await a recorded compliance review;
  no analytics (G-03); no live billing.
- **Recommended sequence.** P18 hosted scheduling → P19 accessibility remainder → P21 launch gate
  (legal pack, backups, load test, live-key approval). Nothing in the funding, review or browser
  work blocks those.
- **Exact first implementation milestone.** Provision one hosted scheduler: set
  `DISCOVERY_SCHEDULER_SECRET` in the deployment, call `POST /api/cron/discovery` on a daily
  schedule, and confirm `/admin/discovery` moves from `NOT_CONFIGURED` to `VERIFIED` after the
  first successful run. Acceptance: a stored `discovery_runs` row with `trigger = 'schedule'`, the
  console showing `VERIFIED`, and readiness still `READY`.

## 24. P21 update — production hardening and the launch gate's remaining blockers (2026-12-05, branch `feat/caravan-foundation`, HEAD `7f867fd`)

### 24.1 What changed, and what did not

| Area | Finding before this stage | Change | Evidence |
|---|---|---|---|
| Transactional email | Adapter absent; readiness `email: NOT_CONFIGURED` for want of code | Resend adapter with timeout, bounded retry, idempotency key and header-injection refusal; `email_deliveries` records a recipient digest, never the address or body (migration 0033) | Ledger §AE-01, §AE-02 |
| Second factor | Optional in code; a TOTP code could be replayed inside its own 30-second window | Enforcement defaults to `required` in production; the matched step is persisted so a spent code is refused and audited; step-up required for publish, withdraw, verify, reject, `source.manage`, `commercial.manage`, `platform.operate`, `data.governance` | Ledger §AE-03…§AE-05 |
| Rate limiting | Postgres store existed but client addressing trusted `X-Forwarded-For` unconditionally | Header honoured only under `TRUST_PROXY_HEADERS=true` and only for a bare IP; restart persistence and fail-closed behaviour covered by tests | Ledger §AE-06, §AE-07 |
| Readiness | One `status` answering `200`/`503`, with no way to say "serving, not launchable" | `status` (traffic) and `launch` (`GO`/`NO_GO` with blockers) are separate; the database transport is reported and an unencrypted production connection blocks launch without ever being mislabelled TLS | Ledger §AE-08, §AE-09 |
| Restore drill | Claimed, not executable | `npm run db:verify-restore` checks migrations, row counts, owner/membership/application integrity and audit continuity, and refuses the live URL | Ledger §AE-10 |
| Operations | No runbooks | Staging deployment, backup and restore, scheduler, incident response, credential rotation, access review | Ledger §AE-11 |

No architecture was replaced, no table was dropped, no authentication path changed shape, and no
working feature was removed. Frontend work was not started: the only UI-adjacent change is the
`/status` page rendering the same readiness data it already rendered.

### 24.2 Final report for this stage

- **Project version.** `0.1.0` (`package.json`). Readiness serves the same version and reports
  `commit: "unknown"` because no build-time commit variable is injected in this environment.
- **Branch and commit.** `feat/caravan-foundation`, HEAD `7f867fd` (`ac60141` is the substantive
  P21 commit; `7f867fd` fixes the transport report). Working tree clean.
- **Existing architecture.** Unchanged: Next.js 16 App Router, React 19, strict TypeScript;
  25 domain modules under `src/modules`; PostgreSQL 17 through Drizzle with 34 forward-only
  migrations; Auth.js v5 credentials sessions backed by `auth_sessions`; repository-layer
  `AccessContext` on every private read; append-only audit and review tables enforced by database
  triggers. 88 API route handlers, 52 pages.
- **Existing capabilities.** As recorded in §23, plus: real transactional-email transport with
  delivery history, enforced second factor with replay refusal and step-up, shared rate limiting,
  an explicit launch decision, and an executable restore verification.
- **Database and migration status.** `npm run db:status` → `UP_TO_DATE`, 34 applied of 34
  expected. Local PostgreSQL 17.12 only; never applied to a managed provider.
- **API and integration inventory.** 88 route handlers (unchanged). Integration state as reported
  by readiness: auth `READY`; database `READY` with transport reported; payments `NOT_CONFIGURED`
  (`liveEnabled: false`, `safe: true`); storage `NOT_CONFIGURED`; email `NOT_CONFIGURED`;
  rateLimit `NOT_CONFIGURED` (`memory`, not shared); mfa `NOT_CONFIGURED` (no
  `MFA_ENCRYPTION_KEY`); scheduler `NOT_CONFIGURED` (secret unset). No live provider call was made
  and no charge, transfer or purchase was attempted.
- **Security findings.** Two real defects found and fixed: TOTP replay inside the accepted window
  (AE-D1) and a readiness report that called a plaintext connection TLS when the acknowledgement
  flag was set (AE-D7). Two hardening changes: untrusted `X-Forwarded-For` (AE-D3) and an
  `MFA_ENFORCEMENT` schema default that let production run without a second factor (AE-D2). No
  critical or high finding is open in code; the remaining high risks are configuration and
  evidence: no provider account, no managed database, no backup, no enrolled operator, no
  scheduler, no legal sign-off.
- **Test results.** `npx vitest run`: 1237 tests in 115 files pass. `npx playwright test`: 137
  journeys pass against a production build. `npm run typecheck`, `npm run lint`,
  `npm run format:check`, `npm run build`: exit 0. `npm audit --omit=dev`: 0 vulnerabilities.
  `npm run db:verify-restore` ran against a local database and reported per-check results.
- **Deployment status.** Not deployed. Readiness answers `200` with `status: READY` and
  `launch.decision: NO_GO`; the four launch blockers are `email`, `rateLimit`, `mfa` and
  `scheduler`, each of which needs a provider, a secret or a hosting decision.
- **Outstanding defects.** No screen-reader pass (R-222); `style-src 'unsafe-inline'`; bespoke
  CSRF on auth APIs; no document upload, so no malware scanning; no WAF or DDoS protection; no
  load or penetration test; admin step-up covers irreversible actions only; no session-list UI.
- **Recommended sequence.** (1) Choose the managed PostgreSQL and complete a staging deployment
  using `docs/operations/STAGING_DEPLOYMENT.md`; (2) connect Resend with a verified sending domain
  and prove one real registration and one reset; (3) set `RATE_LIMIT_BACKEND=postgres`,
  `MFA_ENCRYPTION_KEY`, `MFA_ENFORCEMENT=required` and enrol every operator; (4) arm the scheduler
  with `DISCOVERY_SCHEDULER_SECRET`; (5) run the first restore drill and record it; (6) legal and
  data-protection sign-off; (7) document upload; (8) live billing last.
- **Exact first implementation milestone.** Stand up staging on the chosen managed PostgreSQL and
  close gate items 5 and 18: apply all 34 migrations there, then restore a provider snapshot into
  a separate database and run `npm run db:verify-restore` against it. Acceptance: `db:status`
  reports `UP_TO_DATE` 34/34 on staging, `/api/health/ready` reports `database.transport: "TLS"`
  and a `GO`/`NO_GO` decision with `email`, `rateLimit`, `mfa` and `scheduler` as the only
  remaining blockers, and the drill record holds the restore output with every integrity check
  `ok: true`.

## Stage 0 — Global funding platform baseline (2026-12-05)

This section re-baselines the repository against the Global Funding Platform master prompt. It is
an audit of what exists, not a plan restated as fact.

### Snapshot

| Field | Value |
|---|---|
| Branch | `feat/caravan-foundation` |
| Commit | `48efc0ec2ef28ee93031611b3973b1b816ebc76e` |
| Published | `main`, `feat/caravan-foundation`, `publish/caravan-funding-platform` all at `48efc0e` on `epejuwon-sketch/Caravan` |
| Package version | `caravan@0.1.0` (no release tag exists; the version field has not been bumped since the foundation commit) |
| Tracked files | 736 |
| Application source | 69,956 lines across `src/**/*.ts{,x}` |
| Modules | 25 under `src/modules/` |
| API routes | 88 (`src/app/api/**/route.ts`) |
| Pages | 52 (`src/app/**/page.tsx`), 12 of them under `/admin` |
| Database | 96 `pgTable` definitions, 34 migrations in `drizzle/` |
| Documentation | 22 markdown files at the repository root and in `docs/` |
| Working tree | clean |

### Baseline gates, run at this commit

| Gate | Command | Result |
|---|---|---|
| Unit suite | `npm run test:unit` | **67 files, 710 tests passed**, 12.89 s |
| Database suite | `npm run test:db` (PostgreSQL 17 installed in the sandbox, fresh database) | **48 files, 527 tests passed** |
| Migrations | `npm run db:migrate` then `npm run db:status` | **34 applied, 34 expected, `UP_TO_DATE`** on a fresh database |
| Browser suite | `npx playwright test` after `E2E_FIXTURES_ALLOWED=1 npm run e2e:fixtures` and `npm run e2e:accounts` | **137 tests passed**, 55.8 s, 13 specs |
| Production build | `npm run build` | exit 0 |
| Types | `npm run typecheck` | exit 0 |
| Lint | `npm run lint` | exit 0 |
| Formatting | `npm run format:check` | clean |

Total automated coverage at this commit: **1,374 tests across three suites, all passing.**

Two setup facts are worth recording because they change what "green" means. The database suite needs
a running PostgreSQL; the sandbox had none, so a server was installed and `caravan_test` created
before the suite could run — CI already does this, a developer machine may not. The browser suite
needs Playwright's Chromium plus both fixture scripts (`e2e:fixtures` for organisations and
applications, `e2e:accounts` for the three sign-in accounts); running only one of them produces 16
login timeouts that look like application defects and are not.

### Architecture map

- **Runtime.** Next.js 16.5 App Router, React 19.3, TypeScript 5.9 strict. Route handlers under
  `src/app/api`, server components for reads, server actions where a mutation needs the form.
- **Data.** PostgreSQL 17 with Drizzle ORM. 96 tables, 34 versioned SQL migrations, enums in
  `src/modules/database/schema/enums.ts`, reference tables for countries, currencies, organisation
  types and sectors.
- **Auth.** Auth.js v5 with credentials, email verification, password reset, TOTP MFA with
  step-up for privileged actions, session cookies.
- **Authorisation.** Capability checks in `src/modules/authz`, `AccessContext` threaded through
  services, organisation membership with owner/administrator/member/viewer roles.
- **Domain modules.** `opportunities`, `discovery` (retrieval, parsers, publishers, normalisation,
  deduplication, governance, scheduling), `assessment` (eligibility), `search`, `applications`
  (checklist, questions, notes, tasks, awards, budget), `readiness`, `review` (reviewer workflow),
  `intelligence` (Gemini discovery analysis), `commercial` (plans, subscriptions, Paystack and
  Flutterwave adapters, entitlements, invoices), `audit`, `privacy`, `retention`, `email`,
  `contact`, `health`.
- **Background work.** Scheduler entry point at `/api/cron/discovery`, guarded by a shared secret;
  no scheduler calls it because no host is provisioned.
- **Observability.** `/api/health` and `/api/health/ready` report database, email, rate limit, MFA
  and scheduler state; `/status` renders the readiness report publicly.
- **Testing.** Vitest in two projects (`unit`, `db`) plus 13 Playwright specs against a production
  build.

### Position against the master prompt

| Area | State | Evidence | Gap to close |
|---|---|---|---|
| Applicant profiles for individuals through institutions | IMPLEMENTED AND TESTED | 10 organisation types, profile fields with per-field purpose, six audience landing pages | Corporate/multinational and public-sector profiles are types, not distinct workflows |
| Funding taxonomy | PARTIALLY IMPLEMENTED | 16 `financial_instrument` values including grant, loan, equity, guarantee, procurement, fellowship, scholarship, technical assistance, subsidy, research | No concessional, venture capital, accelerator, sponsorship, donation, tax credit, export support, challenge fund, PPP or corporate-supplier distinction |
| Loan/equity/tender never shown as a grant | IMPLEMENTED AND TESTED | `funding_structure`, `funding_amount_kind`, instrument-specific checks; instrument classification clamps to evidence | Display layer must be re-checked once new instruments land |
| Exact money and currencies | IMPLEMENTED AND TESTED | Minor units with `BigInt` arithmetic in `commercial/money.ts`; `fundingMinMinor`/`fundingMaxMinor` with a currency FK and a check constraint | No exchange-rate table or conversion display, by design; document that no conversion is shown |
| Opportunity provenance | IMPLEMENTED AND TESTED | `evidence_claim`, `evidence_source_type`, verification items, last-checked columns, audit events | Field-level provenance exists in the evidence tables; the detail page does not yet expose it per field |
| Status lifecycle | PARTIALLY IMPLEMENTED | 9 stored statuses: draft, pending_review, verified, published, suspended, withdrawn, rejected, expired, archived | No stored `SOURCE_VERIFIED` vs `ELIGIBILITY_REVIEW` split; `closing_soon` is a sort key, not a status |
| Deduplication | IMPLEMENTED AND TESTED | `discovery/deduplication`, duplicate decisions enum, tests | Content-similarity matching is heuristic; cross-funder duplicates are not merged |
| Nigeria-first discovery | PARTIALLY IMPLEMENTED | 10 Nigerian sources in `discovery/nigeria-sources.ts`; 4 active (BOI, LSETF, Find-a-Grant UK, GOV.UK IFS), 1 blocked (SMEDAN), 1 retired (NEPC), 2 under review (NITDA, TETFund) | Coverage is thin against the prompt's federal/state/DFI/bank/foundation list; no state-level pack beyond Lagos |
| Global discovery | PARTIALLY IMPLEMENTED | 32 official URLs registered across GB, US, CA, AU, NZ, SG, JP, KR, IN, MX, CL, SA plus AfDB, ADB, EU, World Bank; most are `discovered` and inert | Activation requires per-source terms and robots review; no African expansion pack |
| Source governance | IMPLEMENTED AND TESTED | `source-governance.manifest.json`, `npm run source:manifest -- plan/apply`, review rows, audit events | None for the mechanism; the work is per-source review |
| Search and filters | IMPLEMENTED AND TESTED | Filters for instrument, country, applicant type, amount, deadline, status; saved searches and alerts | No match-explanation surface ("which rule you satisfy") |
| Saved opportunities and alerts | IMPLEMENTED AND TESTED | Saved searches, notification preferences, email digest | Delivery depends on an email provider that is not configured |
| Application readiness | IMPLEMENTED AND TESTED | Checklist, questions, notes, tasks, awards, budget, review states | Document upload is blocked: no object storage, checklist items stay `blocked` |
| Documents | NOT IMPLEMENTED | No storage adapter; `applications/checklist.ts` states the block explicitly | Needs GCS or equivalent, virus scanning, signed URLs, retention |
| AURIELA assistant | NOT IMPLEMENTED | No chat route, component or conversation model. Gemini exists only as admin discovery intelligence (`src/modules/intelligence/gemini/*`, `/api/v1/discovery/intelligence`) with budget, redaction and prompt versioning | Whole feature: retrieval, citations, chat UI, privacy, rate limits, audit |
| Funder workspace | NOT IMPLEMENTED | No funder role, programme publishing, or verification of funders as publishers | Whole feature |
| Organisation roles | PARTIALLY IMPLEMENTED | owner, administrator, member, viewer | No finance, legal/compliance, programme manager or contributor roles |
| Admin console | IMPLEMENTED AND TESTED | 12 admin pages: applications, audit, commercial, data-governance, discovery, integrations, intelligence, organisations, readiness, security | No funder verification queue, no scam-report queue |
| Analytics | PARTIALLY IMPLEMENTED | Admin overview and discovery overview with run statistics | No defined data-quality metric set (stale rate, duplicate rate, coverage) |
| Payments | IMPLEMENTED BUT NOT LIVE-VERIFIED | Paystack and Flutterwave adapters with signature verification, test-mode assertion, webhook handling, invoices | No live credentials; no live transaction has been run and none should be |
| Security controls | IMPLEMENTED AND TESTED | MFA with step-up, CSRF, rate limits, upload validation absent by design, audit log, security headers, CSP, secret handling | Threat model needs the new surfaces (AURIELA, uploads, funder publishing) |
| Deployment | NOT IMPLEMENTED | CI runs format, lint, typecheck, unit tests and build; no deploy job, no GCP or Cloudflare resource exists | Staging and production environments, managed PostgreSQL, object storage, scheduler, secrets |
| Accessibility | IMPLEMENTED AND TESTED | Contrast, text-zoom and mobile-overflow gates in Playwright | Manual screen-reader pass still outstanding |

### What must not be rebuilt

The opportunity model, evidence and verification tables, discovery pipeline and source governance,
auth and authorisation, commercial adapters, admin console, audit log and the test suites are sound
and carry 1,374 passing tests. The master prompt's stages extend them; they do not replace them.

### Stage 0 verdict

The platform is a working, well-tested applicant-side product with a governed discovery pipeline and
a small but real Nigerian source pack. It is **not** yet the global infrastructure the prompt
describes: the assistant, the funder side, document handling, the wider taxonomy, expansion country
packs and any deployment are genuinely absent. Nothing in the repository is fabricated — no
opportunity counts, funding totals or traction figures are asserted anywhere, and the readiness
report says `NO_GO`.
