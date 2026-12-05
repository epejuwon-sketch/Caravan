# Deployment strategy

Status: **strategy only. Nothing is deployed.** There is no hosting account, no domain, no cloud
database, no object storage and no deploy workflow. This document records the intended target, the
decisions that block it, and the conditions a first deployment must satisfy.

## 1. Current state

| Item                      | State                                           |
| ------------------------- | ----------------------------------------------- |
| Application deployed      | No                                              |
| Hosting provider selected | No (Vercel is the leading candidate)            |
| Domain                    | None registered for this project                |
| Managed PostgreSQL        | No                                              |
| Object storage            | No                                              |
| Transactional email       | No                                              |
| Payment provider          | No                                              |
| CI deploy job             | None; `ci.yml` only verifies                    |
| Environments              | `development` (local) and a local test database |

## 2. Target architecture

```
User ──HTTPS──► Edge (CDN, WAF, TLS)
                  │
                  ▼
        Next.js application (serverless or container)
          │            │              │
          │            │              └──► Object storage (private, signed URLs)
          │            └──► Transactional email provider
          ▼
   Managed PostgreSQL (PITR, connection pooling)
          ▲
          │
   Scheduled jobs (crawls, review sweeps) — separate runtime
```

Four runtime concerns must be separated because their constraints differ:

1. **Request/response** — the Next.js application. Short-lived, horizontally scaled.
2. **Scheduled jobs** — discovery runs and review sweeps. Long-running, network-bound, must not
   run inside a request.
3. **Database migrations** — a one-shot job with elevated credentials, gated and reversible.
4. **Operational scripts** — reviewer provisioning and admin CLI, run by a person with credentials.

## 3. Environments

| Environment | Purpose                  | Data                                                 | Secrets                                |
| ----------- | ------------------------ | ---------------------------------------------------- | -------------------------------------- |
| Local       | Development              | Synthetic fixtures only                              | `.env.local`, gitignored               |
| Test        | Automated suites         | Temporary databases created and dropped by the suite | Throwaway values in CI                 |
| Preview     | Review of a pull request | Synthetic fixtures; never a copy of production       | Provider-managed preview secrets       |
| Production  | Real users               | Real data; PITR enabled                              | Provider secret store, least privilege |

Rules:

- Preview environments must never point at a production database or bucket.
- No production data is copied to a lower environment. If a bug needs real data, it is reproduced
  with a synthetic fixture.
- Each environment has its own credentials. A shared credential is a defect.

## 4. Provider decision

**Application.** Vercel is the leading candidate: the runtime is Next.js, preview deployments make
review cheap, and the platform handles TLS and edge caching. The alternative is a container on a
regional provider (Fly.io, Render, Railway or a Nigerian host), which matters if data residency or
latency to Lagos dominates.

**Database.** A managed PostgreSQL provider with point-in-time recovery, `pg_trgm`, connection
pooling and a region choice. Candidates: Neon, Supabase, RDS, Cloud SQL. Supabase is a candidate
only as a host; auth and storage stay in the application.

**Blocking decisions (owner):**

1. Hosting provider and region.
2. Data residency: Nigeria, EU or UK. This drives the privacy analysis and the latency budget.
3. Monthly budget ceiling.
4. Domain name and who controls DNS.
5. Whether a Nigerian entity contracts with providers, which affects payment and tax.

## 5. Configuration and secrets

- Every variable is declared in `src/modules/config/env-spec.ts` and documented in `.env.example`.
- Production secrets live in the provider's secret store, never in the repository or a build log.
- `AUTH_SECRET` is at least 32 bytes from a CSPRNG, unique per environment.
- `DATABASE_URL` uses a pooled connection string and `sslmode=require`.
- `BILLING_LIVE_ENABLED` stays `false` until a recorded launch approval exists.
- `ALLOW_PROD_MIGRATION` is set only for the migration job, then removed.
- Readiness (`/api/health/ready`) reports which subsystems are unconfigured, by name, never by
  value.

## 6. Release process

1. Pull request → CI (`format`, `lint`, `typecheck`, unit, database, build).
2. Review: at least one reviewer; a change to auth, payments, uploads or personal data needs an
   explicit security review note.
3. Merge to the release branch.
4. Preview deployment verified against a synthetic dataset.
5. Migration job runs with `ALLOW_PROD_MIGRATION=true`, after a verified backup.
6. Application deploy.
7. Smoke checks: `/api/health`, `/api/health/ready`, `/opportunities`, sign-in, `/review` gate.
8. Watch logs and error rate for 30 minutes.

## 7. Rollback

- Application: redeploy the previous build. Vercel keeps immutable deployments; a container host
  keeps the previous image tag.
- Database: migrations are forward-only. A rollback is a new forward migration that restores the
  previous shape, or a restore from PITR if data is corrupted. Every migration must be reviewed for
  whether it can be applied while the previous application version is still serving (expand/contract
  pattern).
- Feature flags gate risky behaviour; a flag flip is faster than a deploy.

## 8. Backup and recovery

| Item           | Requirement                                                        |
| -------------- | ------------------------------------------------------------------ |
| Database       | PITR enabled; daily logical dump retained 30 days off-provider     |
| Object storage | Versioning on; deletion protection on the document bucket          |
| Restore drill  | Before launch, then quarterly; record recovery time                |
| Secrets        | Backed up in the provider's store with break-glass access recorded |
| Configuration  | Infrastructure and environment contract in the repository          |

## 9. Observability

Before launch, at minimum:

- Structured logs shipped to a queryable store, with request id correlation.
- Error tracking (Sentry or equivalent) with release tagging and PII scrubbing.
- Uptime checks on `/api/health` and a real catalogue page.
- Alerts on: error rate, p95 latency, failed migrations, job failures, database connection
  saturation.
- A dashboard for the review queue: records waiting, oldest waiting, conflicts open.

None of this exists today.

## 10. Jobs

Discovery and the review sweeps must run as scheduled jobs:

- `npm run discovery:run -- --due` — per-source runs, requires `DISCOVERY_ENABLED` and
  `DISCOVERY_ALLOW_NETWORK`.
- `npm run review:sweep -- --material --freshness` — classification and recheck tasks.

Both are idempotent and safe to re-run. A job failure must alert, not silently skip.

Discovery also has an HTTP entry point for a hosted scheduler:
`GET|POST /api/cron/discovery` with `Authorization: Bearer $DISCOVERY_SCHEDULER_SECRET`.
Set that secret to 32 characters or more; with it unset the route answers 503 and starts
nothing. Vercel's cron sends `Authorization: Bearer $CRON_SECRET`, so set both to the same
value. Once a day is the intended cadence (`0 5 * * *`), which matches the 1440-minute
polling interval the Nigerian sources are registered with.

The scheduler is only _verified_ once a run it started has completed: the admin console
reads `CONFIGURED_NOT_YET_VERIFIED` until then, and `VERIFIED` after.

## 11. Cost model (order of magnitude, not a quote)

| Item                | Driver                                           |
| ------------------- | ------------------------------------------------ |
| Application hosting | Requests and build minutes; low traffic is cheap |
| Database            | Storage, connections, PITR retention             |
| Object storage      | Document volume and egress                       |
| Email               | Messages sent                                    |
| Error tracking      | Events per month                                 |
| Jobs                | Runtime minutes                                  |

Costs must be measured, not estimated into a business plan. No figure in this document is a
commitment.

## 12. Go-live checklist

- [ ] Owner decisions in §4 recorded.
- [ ] Production database provisioned with PITR and a tested restore.
- [ ] Secrets set; `AUTH_SECRET` unique; live billing disabled.
- [ ] Migrations applied and `db:status` reports `UP_TO_DATE`.
- [ ] `/api/health/ready` reports expected states.
- [ ] Error tracking and uptime checks live.
- [ ] Rate limiter backed by a shared store.
- [ ] Privacy notice, terms and retention schedule reviewed by counsel.
- [ ] At least one real source registered and reviewed by a named reviewer.
- [ ] At least one opportunity verified end to end by a human.
- [ ] Backups verified by a restore drill.
- [ ] Incident contacts and rollback procedure documented.

Until every box is ticked, the platform is not launched, and no document may say it is.

## 13. Blockers

| Blocker                                   | Owner action needed                             |
| ----------------------------------------- | ----------------------------------------------- |
| No hosting account                        | Choose provider and region; provide credentials |
| No domain                                 | Register and delegate DNS                       |
| No managed database                       | Provision; provide a pooled connection string   |
| No email provider                         | Choose provider; verify a sender domain         |
| No storage                                | Provision a private bucket                      |
| No payment merchant account               | Legal/tax review, then provider onboarding      |
| No reviewer staffing                      | Decide who reviews and when                     |
| No counsel review of NDPA/UK GDPR posture | Engage counsel                                  |
