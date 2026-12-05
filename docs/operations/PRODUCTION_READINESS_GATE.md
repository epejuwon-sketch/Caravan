# Production readiness gate

Recorded 2026-12-05 against branch `feat/caravan-foundation`. Every row is a claim with the
command or artefact that supports it. A row is `PASS` only when the evidence exists in this
repository and was produced by the command shown; nothing here is inferred from a green unit test
alone.

**Decision: NO-GO for public launch.** The application is safe to demonstrate and to run against a
private database, but three gates cannot close inside the repository: transactional email, a
staging environment on the chosen managed PostgreSQL, and legal/data-protection sign-off. Live
billing is additionally blocked by provider approval.

## Gate items

| #   | Item                                        | State                   | Evidence                                                                                                                                                                    | Blocker                                                                      |
| --- | ------------------------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 1   | Type checking, lint and formatting          | PASS                    | `npm run typecheck`, `npm run lint`, `npm run format:check` all exit 0                                                                                                      | —                                                                            |
| 2   | Unit, API and database tests                | PASS                    | `npx vitest run`: 1200 tests in 111 files, including the PostgreSQL suites                                                                                                  | —                                                                            |
| 3   | Browser journeys against a production build | PASS                    | `npx playwright test`: 137 journeys, including signed-in admin, tenant isolation, privacy export and erasure, and the accessibility gate                                    | —                                                                            |
| 4   | Production build                            | PASS                    | `npm run build` exits 0 and emits the route table                                                                                                                           | —                                                                            |
| 5   | Database schema                             | PASS                    | `npm run db:status` → `UP_TO_DATE`, 33 applied of 33 expected                                                                                                               | Never applied to a managed provider (R-88)                                   |
| 6   | Production dependency advisories            | PASS                    | `npm audit --omit=dev` → 0 vulnerabilities                                                                                                                                  | Dev-only `esbuild` chain remains (R-221)                                     |
| 7   | Security headers                            | PASS                    | `curl -D -` on `next start`: CSP nonce + `strict-dynamic`, HSTS, `nosniff`, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, COOP/CORP, referrer and permissions policies | —                                                                            |
| 8   | Route authorisation sweep                   | PASS                    | All 88 `src/app/api/**/route.ts` reviewed; private routes resolve an actor or a service credential                                                                          | —                                                                            |
| 9   | Webhook authentication                      | PASS                    | Signature verified before parsing, constant-time compare, idempotent claim, invalid attempts audited                                                                        | No live provider account                                                     |
| 10  | Payment safety                              | PASS (test mode only)   | `BILLING_LIVE_ENABLED` unset; readiness reports `payments: NOT_CONFIGURED, liveEnabled: false, safe: true`                                                                  | Live keys and approval (B-08)                                                |
| 11  | Privacy: export and erasure                 | PASS                    | `tests/db/privacy.test.ts` (5), `tests/e2e/privacy.spec.ts` (3)                                                                                                             | Manual erasure tooling for dependent records                                 |
| 12  | Adult age gate                              | PASS                    | Schema, API (`400` without the attestation) and browser test                                                                                                                | —                                                                            |
| 13  | Accessibility gate                          | PASS with limits        | Contrast, reflow, target size, keyboard and labels measured; two defects fixed                                                                                              | No screen-reader pass (R-222)                                                |
| 14  | Rate limiting                               | FAIL for multi-instance | Readiness reports `rateLimit: NOT_CONFIGURED, backend: memory, shared: false`                                                                                               | `RATE_LIMIT_BACKEND=postgres` is supported but not set (R-39)                |
| 15  | Second factor for privileged accounts       | FAIL                    | Readiness reports `mfa: NOT_CONFIGURED`, `enforcement: optional`                                                                                                            | `MFA_ENCRYPTION_KEY` not provisioned (R-220); MFA is optional in code (R-15) |
| 16  | Transactional email                         | FAIL                    | Readiness reports `email: NOT_CONFIGURED`; registration and reset answer `503`                                                                                              | Provider account and credentials (R-38)                                      |
| 17  | Document storage and malware scanning       | NOT APPLICABLE          | No upload endpoint exists; `storage: NOT_CONFIGURED`                                                                                                                        | P11 scope, deliberately after 16 (R-11, R-83)                                |
| 18  | Backups and restore drill                   | BLOCKED                 | No managed database exists to back up                                                                                                                                       | Hosting decision; no backup exists (R-34, R-88)                              |
| 19  | WAF and DDoS protection                     | BLOCKED                 | Nothing deployed                                                                                                                                                            | Hosting decision (R-88)                                                      |
| 20  | Scheduler                                   | FAIL                    | Readiness reports `scheduler: NOT_CONFIGURED`; jobs run only when invoked                                                                                                   | `DISCOVERY_SCHEDULER_SECRET` and a cron provider (R-145)                     |
| 21  | Legal pack                                  | FAIL                    | Privacy, terms and cookie notices are preliminary drafts marked "requires legal review"                                                                                     | Nigerian and UK review (R-217)                                               |
| 22  | Data-protection registration                | BLOCKED                 | NDPC position unconfirmed; ICO fee decision pending for UK                                                                                                                  | Owner + Legal (R-20, R-24)                                                   |
| 23  | Incident response and on-call               | NOT STARTED             | No runbook or rota                                                                                                                                                          | Owner                                                                        |
| 24  | Load and penetration testing                | NOT STARTED             | Never performed                                                                                                                                                             | Staging environment first (R-88)                                             |

## What readiness does and does not mean

`GET /api/health/ready` answers `READY` when the application can serve traffic: configuration is
complete, the database answers, migrations are current and auth is configured. It is deliberately
not a launch gate. The same response reports `email`, `storage`, `payments`, `rateLimit`, `mfa` and
`scheduler` as `NOT_CONFIGURED`, and a deployer who reads only `READY` will ship a build in which
nobody can complete registration.

## Exit criteria for this gate

1. Items 14, 15, 16 and 20 pass in the staging environment with values set there, not locally.
2. Item 5 and item 18 pass against the managed provider, with a recorded restore.
3. Item 21 is signed by a qualified reviewer, and item 22 has a written position for both markets.
4. Items 23 and 24 have artefacts: a runbook with names, and a load and penetration report with
   findings closed or accepted in writing.
5. Live billing stays off (`BILLING_LIVE_ENABLED` unset) until a test-mode payment has been
   demonstrated end to end and recorded.
