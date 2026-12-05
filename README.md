# CARAVAN

CARAVAN is a standalone funding and opportunities platform. It is not a module of E.V. or ULTRON.

It is being built to organise legitimate grants, competitions, accelerators and support
programmes for individuals, entrepreneurs, NGOs, hospitals, schools and larger organisations,
starting with Nigeria.

## Product vision

CARAVAN is funding and opportunity infrastructure, not a grant directory. It takes an applicant from
"I need funding" to "I applied, and I know what happened":

**DISCOVER → VERIFY → QUALIFY → PREPARE → APPLY → TRACK → GROW**

Every published opportunity carries a source, a named reviewer, a checklist and a last-checked date,
and every financial instrument is labelled for what it is: a grant is a grant, a loan is a loan, a
tender is a contract. Machines discover; people verify. The verified catalogue is free to browse;
paid tiers sell workflow — matching, documents, tracking, alerts and team access.

The full specification is in [`docs/product/`](docs/product) and
[`docs/architecture/COMPLETE_SYSTEM_SPECIFICATION.md`](docs/architecture/COMPLETE_SYSTEM_SPECIFICATION.md).
All prices are recommendations awaiting owner approval, and nothing described there beyond the
"What exists today" table is implemented.

**Status: foundation build (v0.1.0), not deployed.** The site explains the platform, the seven
applicant pathways and the verification standard, and it states plainly what does not exist. People
can register, sign in, manage a profile, enrol a second factor, manage an organisation workspace and
sign out. A catalogue, a discovery pipeline and a human review workflow exist in code, but **there is
no opportunity record in any environment** — every published record ever rendered came from a
synthetic test fixture. There are no real funding records, no document upload, no notifications and
no live billing. Transactional email has a real transport but no provider account, so registration
cannot complete on a deployment. Nothing in this repository should be read as a working funding
service.

`GET /api/health/ready` separates the two questions that matter. `status` says whether this process
can serve traffic; `launch` says whether the build may be opened to the public and lists every
blocker. Today it reports `READY` and `NO_GO`, with `email`, `rateLimit`, `mfa` and `scheduler`
outstanding — each needs a provider, a secret or a hosting decision, not code.

## What exists today

| Area                                                                 | State                               |
| -------------------------------------------------------------------- | ----------------------------------- |
| Next.js 16 application shell (App Router, TypeScript strict)         | Implemented                         |
| Environment contract with classification and validation              | Implemented                         |
| PostgreSQL 17 connection, Drizzle migrations, baseline migration     | Implemented                         |
| Core domain schema: 96 tables, constraints, publication guard        | Implemented (no data)               |
| Reference seed (currencies, countries, regions, vocabularies)        | Implemented                         |
| Readiness model with honest per-subsystem states                     | Implemented                         |
| `GET /api/health` (liveness) and `GET /api/health/ready` (readiness) | Implemented                         |
| Security headers, nonce-based CSP, request IDs, structured logging   | Implemented                         |
| Registration, email verification, sign-in, password reset            | Implemented (no provider account)   |
| Server-side sessions, revocation, account lockout                    | Implemented                         |
| Organisation roles, permission matrix, resource ownership checks     | Implemented                         |
| Account area (`/account`) and account APIs                           | Implemented                         |
| Public website: 7 pathways, about, how it works, legal drafts        | Implemented                         |
| SEO: canonical metadata, Open Graph image, sitemap, robots           | Implemented                         |
| Contact form with shared client/server validation                    | Implemented (no delivery)           |
| Unit, database and browser test suites                               | Implemented                         |
| Funding-provider and opportunity registry with evidence and review   | Implemented (no data)               |
| Public opportunity catalogue with search and published-only reads    | Implemented (no data)               |
| Discovery: source registry, SSRF-safe retrieval, connectors, dedupe  | Implemented (disabled, no data)     |
| Curated CSV/JSON opportunity import (draft-only)                     | Implemented                         |
| Reviewer console (`/review`), verification workflow, source recheck  | Implemented (CLI provisioning)      |
| Applicant readiness assessment (`/readiness`)                        | Implemented                         |
| Application workspace: lifecycle, checklist, tasks, budget, awards   | Implemented                         |
| Document metadata registry (no upload, no storage driver)            | Implemented (metadata only)         |
| Billing: plans, prices, subscriptions, invoices, provider events     | Implemented (sandbox, no charge)    |
| Admin console (`/admin`): users, organisations, commercial, audit    | Implemented                         |
| Second factor (TOTP), recovery codes, `/account/security`            | Implemented (needs a key)           |
| Enforced second factor, replay refusal, step-up for reviewer actions | Implemented (nobody enrolled yet)   |
| Shared rate-limit store (`RATE_LIMIT_BACKEND=postgres`)              | Implemented                         |
| Retention runs with dry-run and recorded counts                      | Implemented (manual, no scheduler)  |
| Transactional email: Resend transport, retry, delivery log           | Implemented (no provider account)   |
| Launch gate: `launch.decision` with named blockers                   | Implemented (`NO_GO`)               |
| Restore verification (`npm run db:verify-restore`)                   | Implemented (never run on a backup) |
| Operations runbooks (deploy, backup, scheduler, incident)            | Written, never exercised            |
| Notifications (in-app and email on events)                           | Not implemented                     |

The `/status` page renders the live readiness report, including subsystems that are
deliberately not configured yet.

The build carries 1,237 tests across 115 files and 137 browser journeys; both suites pass against a
local PostgreSQL 17 instance and a production build. None of it has run against a managed database,
a real email provider or a payment provider.

## Requirements

- Node.js 24 (see `.nvmrc`)
- PostgreSQL 17 for anything beyond the static pages

## Quick start

```bash
npm ci
cp .env.example .env.local          # then edit DATABASE_URL, AUTH_SECRET
npm run db:migrate                  # apply migrations
npm run dev                         # http://localhost:3000
```

Full instructions, including database creation, test databases and troubleshooting, are in
[`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md).

## Commands

| Command                          | Purpose                                                 |
| -------------------------------- | ------------------------------------------------------- |
| `npm run dev`                    | Development server                                      |
| `npm run build` / `npm start`    | Production build and server                             |
| `npm run lint`                   | ESLint                                                  |
| `npm run typecheck`              | `tsc --noEmit`                                          |
| `npm run test:unit`              | Unit and API tests (no database)                        |
| `npm run test:db`                | Database integration tests (needs `TEST_DATABASE_URL`)  |
| `npm run test:e2e`               | Playwright browser tests (needs a build)                |
| `npm run test:e2e:auth`          | Authentication browser tests (test database, outbox)    |
| `npm run db:generate`            | Generate a migration from schema changes                |
| `npm run db:seed`                | Seed reference data only (idempotent)                   |
| `npm run db:migrate`             | Apply pending migrations                                |
| `npm run db:status` / `db:check` | Read-only migration and connectivity checks             |
| `npm run reviewer:provision`     | Grant, suspend or revoke reviewer authority (CLI only)  |
| `npm run review:sweep`           | Classify source changes and open recheck tasks          |
| `npm run verify`                 | Format check, lint, typecheck, unit tests, build        |
| `npm run db:verify-restore`      | Check a restored database without touching the live one |

## Documentation

The programme documents below describe the architecture and governance that bind every later
change. Start with the baseline and the status ledger; they are the honest summary.

- [`docs/engineering/REPOSITORY_BASELINE.md`](docs/engineering/REPOSITORY_BASELINE.md) — what the repository actually contains
- [`docs/engineering/IMPLEMENTATION_STATUS.md`](docs/engineering/IMPLEMENTATION_STATUS.md) — capability status with evidence
- [`docs/architecture/TECHNOLOGY_DECISIONS.md`](docs/architecture/TECHNOLOGY_DECISIONS.md) — stack evaluation and decision record
- [`docs/architecture/SYSTEM_ARCHITECTURE.md`](docs/architecture/SYSTEM_ARCHITECTURE.md) — components, boundaries, diagram
- [`docs/architecture/OPPORTUNITY_DATA_GOVERNANCE.md`](docs/architecture/OPPORTUNITY_DATA_GOVERNANCE.md) — field contract, provenance, states
- [`docs/security/SECURITY_POLICY.md`](docs/security/SECURITY_POLICY.md) — governing security policy
- [`docs/product/PRODUCT_VISION.md`](docs/product/PRODUCT_VISION.md) — vision, segments, stage plan
- [`docs/engineering/DEVELOPMENT_STANDARDS.md`](docs/engineering/DEVELOPMENT_STANDARDS.md) — standards and status vocabulary
- [`docs/operations/DEPLOYMENT_STRATEGY.md`](docs/operations/DEPLOYMENT_STRATEGY.md) — target deployment and blockers
- [`docs/product/PRODUCT_REQUIREMENTS.md`](docs/product/PRODUCT_REQUIREMENTS.md) — requirements with status and traceability
- [`docs/product/CUSTOMER_PERSONAS.md`](docs/product/CUSTOMER_PERSONAS.md) — nine personas across the applicant segments
- [`docs/product/USER_JOURNEYS.md`](docs/product/USER_JOURNEYS.md) — five applicant journeys, step by step
- [`docs/product/OPPORTUNITY_TAXONOMY.md`](docs/product/OPPORTUNITY_TAXONOMY.md) — 25 categories, instruments and schema gaps
- [`docs/product/COMPETITIVE_LANDSCAPE.md`](docs/product/COMPETITIVE_LANDSCAPE.md) — competitors, cited sources, positioning
- [`docs/product/BUSINESS_MODEL.md`](docs/product/BUSINESS_MODEL.md) — revenue streams, cost structure, moats
- [`docs/product/PRICING_STRATEGY.md`](docs/product/PRICING_STRATEGY.md) — six tiers, entitlements, **prices unapproved**
- [`docs/product/GLOBAL_EXPANSION_STRATEGY.md`](docs/product/GLOBAL_EXPANSION_STRATEGY.md) — country configuration and phase gates
- [`docs/product/PRODUCT_ROADMAP.md`](docs/product/PRODUCT_ROADMAP.md) — milestones M1–M10 mapped to stages P09–P21
- [`docs/product/SUCCESS_METRICS.md`](docs/product/SUCCESS_METRICS.md) — metric definitions; no fabricated values
- [`docs/architecture/COMPLETE_SYSTEM_SPECIFICATION.md`](docs/architecture/COMPLETE_SYSTEM_SPECIFICATION.md) — modules, data, APIs, permissions, approval policy

Existing technical documents:

- [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) — local setup, database, testing
- [`docs/PUBLIC_PLATFORM.md`](docs/PUBLIC_PLATFORM.md) — public routes, content model, contact API
- [`docs/AUTHENTICATION.md`](docs/AUTHENTICATION.md) — accounts, sessions, roles, authorisation
- [`docs/AUTHORISATION.md`](docs/AUTHORISATION.md) — access-context model and private read-path inventory
- [`docs/DATA_MODEL.md`](docs/DATA_MODEL.md) — tables, constraints, lifecycle, seed, migrations
- [`docs/DISCOVERY.md`](docs/DISCOVERY.md) — discovery architecture, retrieval policy, extraction, dedupe
- [`docs/DISCOVERY_SOURCE_POLICY.md`](docs/DISCOVERY_SOURCE_POLICY.md) — which sources may be registered
- [`docs/DISCOVERY_VERIFICATION.md`](docs/DISCOVERY_VERIFICATION.md) — candidate → reviewer → published
- [`docs/REVIEW_WORKFLOW.md`](docs/REVIEW_WORKFLOW.md) — reviewer grants, evidence, checklist, freshness, `/review`
- [`docs/SECURITY.md`](docs/SECURITY.md) — security posture, controls, reporting
- [`docs/ENGINEERING_GOVERNANCE.md`](docs/ENGINEERING_GOVERNANCE.md) — definition of done, evidence rules
- [`docs/adr/0001-foundation-architecture.md`](docs/adr/0001-foundation-architecture.md) — stack decision
- [`AGENTS.md`](AGENTS.md) — repository memory for agents and contributors

The programme-level audit set is in `CARAVAN_MASTER_AUDIT.md`,
`CARAVAN_CAPABILITY_REGISTER.md`, `CARAVAN_VERIFICATION_LEDGER.md`,
`CARAVAN_RISK_REGISTER.md` and `CARAVAN_IMPLEMENTATION_ROADMAP.md`.

## Principles

1. Verification before publication. An opportunity only becomes `PUBLISHED` after a named human
   reviewer confirms it against stored source evidence. Automated discovery can never verify.
2. Honest status. A subsystem that is not configured reports `NOT_CONFIGURED`; it is never
   presented as working.
3. Private by default. Applicant documents and personal data are designed for private,
   tenant-scoped storage — never a public bucket.
4. No fabricated data. No invented opportunities, customers, revenue or metrics, in code,
   fixtures or documentation.
