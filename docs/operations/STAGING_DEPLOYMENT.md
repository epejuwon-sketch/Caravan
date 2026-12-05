# Staging deployment

Status: **procedure only. No staging environment exists yet.** Every command below has been run
against a local PostgreSQL 17 instance; none has been run against a managed provider. Treat the
first staging deployment as an unverified procedure and record the result in
[`PRODUCTION_READINESS_GATE.md`](./PRODUCTION_READINESS_GATE.md).

The target architecture and hosting decision live in
[`DEPLOYMENT_STRATEGY.md`](./DEPLOYMENT_STRATEGY.md). This document covers the deployment itself.

## 1. What staging must prove

Staging exists to answer the questions the repository cannot:

1. Migrations apply to the chosen managed PostgreSQL version and pooling mode.
2. The application starts with production `NODE_ENV` and no development fallbacks.
3. Email reaches a real inbox through a real provider.
4. Readiness reports `GO`, not `NO-GO`.
5. A backup can be restored and verified with `npm run db:verify-restore`.

A staging deployment that answers fewer than these five is a demo, not staging.

## 2. Required configuration

| Variable                                         | Staging value                           | Why                                                          |
| ------------------------------------------------ | --------------------------------------- | ------------------------------------------------------------ |
| `NODE_ENV`                                       | `production`                            | Enables production-only checks and disables the dev outbox   |
| `APP_URL`                                        | The staging URL, `https://`             | Absolute links in email and metadata                         |
| `DATABASE_URL`                                   | `…?sslmode=require`                     | Readiness fails the launch gate on an unencrypted connection |
| `AUTH_SECRET`                                    | 32+ random bytes, unique to staging     | Session signing                                              |
| `AUTH_TRUST_HOST`                                | `true` only behind a trusted host       | Host header handling                                         |
| `TRUST_PROXY_HEADERS`                            | `true` when the platform terminates TLS | Client address for rate limiting                             |
| `RATE_LIMIT_BACKEND`                             | `postgres`                              | Per-process counters cannot limit a scaled deployment        |
| `MFA_ENCRYPTION_KEY`                             | Base64 32 bytes                         | Second-factor enrolment                                      |
| `MFA_ENFORCEMENT`                                | `required`                              | Refuses privileged access without a second factor            |
| `EMAIL_PROVIDER`, `RESEND_API_KEY`, `EMAIL_FROM` | Real provider, verified sending domain  | Registration and reset                                       |
| `DISCOVERY_SCHEDULER_SECRET`                     | 32+ random bytes                        | Authenticates scheduled discovery                            |
| `BILLING_LIVE_ENABLED`                           | unset                                   | Staging must never charge                                    |

`MFA_ALLOW_UNENROLLED_PRIVILEGED` exists only so a keyless deployment can be operated during
migration. It is reported as `DEGRADED` and must never be set in staging or production.

Secrets belong in the platform's secret store, not in a committed file. `.env.example` lists keys
with descriptions and no values.

## 3. Deployment order

```bash
# 1. Verify the build artefact locally first
npm run verify                 # format, lint, typecheck, unit tests, build

# 2. Apply migrations from a one-off job, never from a request handler
npm run db:status              # expect PENDING with the exact count
npm run db:migrate             # ALLOW_PROD_MIGRATION=1 is required in production
npm run db:status              # expect UP_TO_DATE

# 3. Start the application, then read readiness
curl -s https://staging.example.com/api/health/ready | jq '.launch'
```

The launch decision is `GO` only when every check is ready. `NO-GO` lists each blocker with the
check name and a reason; fix the blocker rather than the report.

## 4. Post-deployment checks

1. `GET /api/health/ready` → `launch.decision: "GO"`, `database.transport: "TLS"`.
2. Register a throwaway account; confirm the verification email arrives and the link works.
3. Request a password reset; confirm the token expires and is single use.
4. Enrol a second factor on the operator account, then confirm privileged access without a code is
   refused.
5. Run `npm run db:verify-restore` against a restore of the staging database.
6. Confirm `BILLING_LIVE_ENABLED` is unset and `checks.payments.safe` is `true`.

## 5. Rollback

Application rollback is a redeploy of the previous build. Migrations are forward-only: every
migration in `drizzle/` is additive and reversible by restoring the pre-deployment snapshot, not by
running a down script. Take a snapshot before `db:migrate` and record its identifier in the
deployment log.

## 6. Known gaps

- No deploy workflow exists; `ci.yml` only verifies.
- No load test has been run, so pool sizing (`DATABASE_POOL_MAX`) is a guess.
- The `sslmode` check reads the connection string; it does not inspect the negotiated cipher.
- Nothing has been exercised against a connection pooler in transaction mode beyond
  `prepare: false`.
