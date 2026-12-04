# Technology decisions (Prompt 01)

Status: accepted 2026-12-03. Supersedes nothing; extends
[`docs/adr/0001-foundation-architecture.md`](../adr/0001-foundation-architecture.md).

This document records the stack CARAVAN uses, the alternatives that were evaluated, and the
conditions under which a decision should be revisited. It is a decision record, not a
description of what is finished: see
[`docs/engineering/IMPLEMENTATION_STATUS.md`](../engineering/IMPLEMENTATION_STATUS.md).

## 1. Starting position

The brief invites a fresh selection of backend, database, frontend, infrastructure, storage and AI
components, and warns against adopting every listed technology automatically.

The repository is not empty. `main` holds only `README.md`, but the latest verified branch
(`92a9ccc`) holds a working, tested implementation of 327 files: Next.js 16 App Router,
PostgreSQL 17 with Drizzle, Auth.js, Zod, 54 tables, 11 migrations and 600 passing tests.

Two selection strategies were possible:

- **A. Greenfield selection.** Choose a stack on paper, then rebuild.
- **B. Evidence-based retention.** Evaluate the same criteria against the working system, keep
  what satisfies them, and record the conditions that would justify a change.

B was chosen. Nothing in the audit shows the current stack failing a requirement the product has
today; the gaps that exist (no deployment, no scheduler, no storage, no email provider, no AI
provider) are missing _integrations_, not a missing architecture. Replacing a tested system to
solve a missing integration would add risk without reducing it.

## 2. Criteria and weights

| Criterion                 | Weight | Why                                                                                         |
| ------------------------- | ------ | ------------------------------------------------------------------------------------------- |
| Security                  | 20%    | The platform holds applicant and organisation documents, and a public claim of verification |
| Long-term maintainability | 20%    | Ten implementation prompts, then years of operation                                         |
| Development velocity      | 15%    | A small team must deliver the remaining stages                                              |
| Database integrity        | 15%    | Opportunity provenance and review history must be trustworthy                               |
| Testing capability        | 10%    | Unit, database and browser suites are the only defence against fabricated state             |
| Operational cost          | 8%     | Pre-revenue; cost must scale with usage, not with architecture                              |
| Performance               | 5%     | Catalogue reads are cheap; write paths are low-volume                                       |
| Global deployment         | 4%     | Nigeria first, UK next; latency is not the current constraint                               |
| AI integration            | 2%     | AI is advisory and not yet permitted to verify or publish                                   |
| Developer ecosystem       | 1%     | Hiring and library availability                                                             |

## 3. Decision summary

| Layer                      | Decision                                                        | Status                                   |
| -------------------------- | --------------------------------------------------------------- | ---------------------------------------- |
| Language                   | TypeScript, `strict`, end to end                                | Implemented                              |
| Application runtime        | Next.js 16 App Router on Node 24                                | Implemented                              |
| UI                         | React 19 server components; no client state library             | Implemented                              |
| Database                   | PostgreSQL 17                                                   | Implemented (local only)                 |
| Data access                | Drizzle ORM + `drizzle-kit`, forward-only SQL migrations        | Implemented                              |
| Authentication             | Auth.js v5 credentials provider, database-backed sessions       | Implemented                              |
| Authorisation              | Application-layer permission matrix + resource ownership checks | Implemented                              |
| Validation                 | Zod schemas shared by client and server                         | Implemented                              |
| Styling                    | Tailwind CSS v4 via PostCSS                                     | Implemented                              |
| Unit and integration tests | Vitest (two projects: `unit`, `db`)                             | Implemented                              |
| Browser tests              | Playwright, Chromium                                            | Implemented                              |
| CI                         | GitHub Actions: format, lint, types, unit, database, build      | Implemented (never executed on GitHub)   |
| Hosting                    | Vercel for the application, managed PostgreSQL elsewhere        | **Planned**                              |
| Object storage             | S3-compatible, private bucket, signed URLs                      | **Planned**                              |
| Transactional email        | Provider-agnostic adapter; outbox in development                | **Planned** (outbox implemented)         |
| Payments                   | Paystack and Flutterwave, sandbox only                          | **Planned** (mode detection implemented) |
| AI                         | Provider-independent interface, advisory only                   | **Planned** (no provider, no call site)  |
| Observability              | Structured JSON logs with redaction; error tracking planned     | Partially implemented                    |
| Infrastructure as code     | Not yet justified                                               | **Planned**                              |

## 4. Decisions and rationale

### 4.1 One TypeScript application, not a split backend and frontend

**Decision.** A single Next.js application that owns both rendering and the HTTP API.

**Why.**

- The security boundary is the session and the service layer, not the process boundary. Splitting
  the process would duplicate session verification across two deployables and create a second
  place for an authorisation check to be forgotten.
- Server components and server actions let a page fetch through the same service functions the API
  uses. There is one read path to test, not two.
- One deployable is one deployment, one log stream, one rollback. At the current scale a second
  deployable buys nothing and costs an operational surface.
- The codebase is already organised as a modular monolith: `src/modules/<domain>` owns its
  repositories and services, and pages and route handlers are thin adapters. Splitting later is a
  refactor inside a known boundary, not a rewrite.

**Rejected: Python/FastAPI backend with a separate frontend.** It is a defensible architecture for
a team that already runs Python services, and it would be the right choice if the workload were
data-science heavy. It is not justified here: it would rewrite 327 tested files, split the session
boundary, and add a second runtime to patch and monitor, in exchange for no capability the product
needs today. The AI boundary is an HTTP client either way.

**Revisit if:** the platform needs heavy batch computation (large-scale crawling, ranking or model
training) that cannot run in a request/response process, or if the team splits into independent
backend and frontend groups with separate release cadences.

### 4.2 PostgreSQL, not a document store or Supabase-managed-only

**Decision.** PostgreSQL 17, accessed with Drizzle, migrated with `drizzle-kit` plus hand-written
SQL for triggers and constraints.

**Why.** The domain is relational and audit-heavy: opportunities, sources, evidence, decisions,
memberships and status history. Integrity rules (a published record must have `published_at`; a
verified record must have a named human; history tables are append-only) are enforced by the
database, not only by application code. Row-level referential integrity and transactional review
flows are the core of the product's trust claim.

**Supabase.** Evaluated as a hosting option, not as a schema owner. It provides managed Postgres,
auth and storage, which would duplicate Auth.js and the storage adapter. It remains a candidate
_host_ for the database if its operational and pricing terms suit; the schema, migrations and
triggers stay in this repository either way.

**Rejected: Prisma.** Viable, but its migration model hides SQL that this project depends on
(triggers, partial indexes, check constraints). Drizzle generates SQL that is reviewed before it
is applied, and the repository already contains hand-appended trigger definitions.

**Rejected: MongoDB or another document store.** Provenance, review history and eligibility joins
are relational; a document store would move integrity into application code.

**Revisit if:** a managed Postgres provider imposes a migration restriction that blocks triggers,
or if read volume requires a dedicated search cluster (see 4.6).

### 4.3 Auth.js with database sessions

**Decision.** Auth.js v5 credentials provider, Argon2id hashing, sessions stored in
`auth_sessions` with a session id in the cookie, revocation and idle expiry checked on every
request.

**Why.** Server-side sessions can be revoked immediately, which a stateless JWT cannot. The
`Actor` is rebuilt from the database on every request, so a suspended account or a revoked
reviewer loses access on the next call.

**Rejected: a third-party identity service.** It would move account data to a processor before the
privacy posture (NDPA, UK GDPR) has been reviewed, and it would not remove the need for
authorisation logic.

**Revisit if:** enterprise customers require SAML SSO or SCIM provisioning, which Auth.js does not
provide natively.

### 4.4 Application-layer authorisation, with the database as a second line

**Decision.** A permission matrix in `src/modules/authz`, resource ownership checks in the
repositories, and review authority as explicit grants. Database constraints enforce the
publication invariants independently.

**Why.** Row-level security is powerful but hard to test and easy to bypass with a service
connection. Application checks are unit- and database-testable. The database still refuses states
that would make the audit trail a lie.

**Revisit if:** the platform exposes a direct database connection to tenants, or a compliance
requirement mandates RLS.

### 4.5 Vitest and Playwright

**Decision.** Vitest with two projects (`unit`, `db`) and Playwright for browser tests.

**Why.** The database suite creates and drops temporary databases and re-applies every migration,
which is the only way to prove a migration works from zero. Playwright runs against a production
build, which is the only way a claim of "works" means anything beyond a unit test.

**Constraint recorded honestly.** A green unit suite is not verification. The status vocabulary
distinguishes `TESTED` from `VERIFIED` for this reason.

### 4.6 Search: PostgreSQL first

**Decision.** Start with `ILIKE` and later PostgreSQL full-text search with weighted fields and
`pg_trgm`; no external search cluster until measurements demand one.

**Why.** The catalogue will be small for a long time. A search service adds an index to keep in
sync, a second failure mode and a monthly bill.

**Revisit if:** catalogue queries exceed roughly 100 ms at p95 on production data, or faceting
requires aggregations Postgres cannot serve cheaply.

### 4.7 Hosting: Vercel plus a managed database, decided but not deployed

**Decision recorded as planned.** Vercel is the leading candidate for the application because the
runtime is Next.js and preview deployments make review cheap. The database must not live on a
platform that cannot guarantee `pg_trgm`, extensions, connection limits and point-in-time
recovery. Cloudflare is a candidate for DNS, WAF and asset caching in front of it.

**Why not decided finally.** There is no owner decision on provider, region (Nigeria or EU), data
residency, or budget. A deployment strategy that names a provider without those answers would be a
guess. See [`docs/operations/DEPLOYMENT_STRATEGY.md`](../operations/DEPLOYMENT_STRATEGY.md).

**Constraint.** Serverless functions and long-running crawls do not mix. Discovery and the review
sweeps must run as scheduled jobs with their own timeout budget, not inside a request.

### 4.8 Storage: S3-compatible, private by default

**Decision recorded as planned.** Documents go to a private bucket; the application issues
short-lived signed URLs after an authorisation check; metadata lives in PostgreSQL. No public
bucket, no direct browser upload without a policy check.

**Why.** Applicant documents are the highest-risk data in the product. A signed URL that is issued
only after an ownership check keeps the authorisation decision in one place.

### 4.9 Email: adapter, not a vendor

**Decision.** A transport interface with `none` and `outbox` implementations today; a real
provider is a configuration change, not a code change.

**Why.** Registration and password reset must be testable without sending mail. The outbox writes
messages to a local directory and is refused in production, so a flow can never report success it
did not achieve.

### 4.10 Payments: sandbox first, mode detection already implemented

**Decision.** Paystack and Flutterwave adapters, test keys only, with a mode detector that refuses
live keys unless `BILLING_LIVE_ENABLED=true` and a recorded approval exists.

**Why.** A live charge during development is an unrecoverable error. The guard exists before the
integration does, which is the correct order.

### 4.11 AI: interface, no provider, no authority

**Decision.** AI may later assist extraction and summarisation behind a provider-independent
interface. It may never verify or publish. No AI call site exists today.

**Why.** The product's promise is that a named human verified each published opportunity. An AI
step that could change that would undermine the only differentiator that matters.

### 4.12 Infrastructure as code: deferred

**Decision.** No Terraform or Pulumi yet. When infrastructure exists, it will be created from code
in `infrastructure/`.

**Why.** Writing IaC for infrastructure that does not exist produces a file that looks like
progress and proves nothing.

## 5. Architecture style

**Modular monolith.** One deployable, explicit module boundaries under `src/modules/<domain>`,
each owning its schema, repositories and services. Cross-module access goes through a service or a
repository, never by reaching into another module's tables. The review module, for example, reads
discovery data only through `src/modules/discovery/repositories`.

**Why not microservices.** There is no scaling pressure, no independent team, and no independent
release cadence. A network boundary would convert compile-time errors into runtime errors.

**Split path, if ever needed.** Each module already has a narrow interface. The first candidates
would be discovery ingestion (long-running, network-bound) and notifications (queue-bound).

## 6. Consequences

- One language and one toolchain: fewer moving parts, one `npm ci`, one lockfile.
- The whole application is bound to Next.js release cadence. The repository tracks Next.js
  upgrades explicitly (`AGENTS.md` records the reminders).
- No Python ecosystem for data work. If ranking or model training arrives, it will be a separate
  service that calls this application, not a rewrite of it.
- Serverless execution limits shape background work: crawls and sweeps must be jobs.

## 7. Review triggers

Re-open this document when any of the following becomes true:

1. A deployment provider cannot run the chosen stack without material workarounds.
2. p95 catalogue latency exceeds the target in `docs/operations/DEPLOYMENT_STRATEGY.md`.
3. A compliance requirement (NDPA, UK GDPR, a customer contract) mandates a control the
   application layer cannot provide.
4. The team grows enough to release backend and frontend independently.
5. An AI capability becomes product-critical rather than advisory.
