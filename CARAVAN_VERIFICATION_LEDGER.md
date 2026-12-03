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
