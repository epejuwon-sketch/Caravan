# System architecture

Status: describes the system as it exists on branch `feat/caravan-foundation` (commit `92a9ccc`
plus this prompt's documentation). Every component is labelled with its real state. A box in a
diagram is not a claim of implementation.

Status vocabulary: **IMPLEMENTED** (code exists), **TESTED** (automated tests exercise it),
**VERIFIED** (exercised against a deployed environment — nothing is), **PARTIAL**, **PLANNED**,
**BLOCKED**.

## 1. Shape of the system

CARAVAN is a modular monolith: one Next.js application, one PostgreSQL database, explicit module
boundaries, and a small number of outbound integrations that are either absent or gated.

```
src/app/            route handlers and pages (thin adapters)
src/modules/<dom>   schema, repositories, services (the domain)
src/lib/            cross-cutting: logging, errors, CSP, rate limit, request id
src/content/        public copy, typed
src/proxy.ts        security headers, CSP nonce, request id
```

A page or route handler may call a module service. A module service may call its own repositories
and, through a narrow interface, another module's service. No module reads another module's tables
directly. This is what makes a later split possible without a rewrite.

## 2. Diagram

```mermaid
flowchart TB
  subgraph Clients
    B[Browser]
    API[API consumer]
  end

  subgraph Edge["Edge / request pipeline (IMPLEMENTED)"]
    P[proxy.ts<br/>CSP nonce, security headers, request id]
    RL[Rate limiter<br/>process-local, PARTIAL]
  end

  subgraph App["Next.js application (IMPLEMENTED)"]
    PUB[Public pages<br/>home, pathways, catalogue, legal, status]
    ACC[Account area and APIs<br/>/account, /api/account/*]
    AUTHAPI[Auth APIs<br/>register, verify, sign-in, reset]
    REV[Reviewer area<br/>/review, /review/&#91;type&#93;/&#91;id&#93;]
    HEALTH[Health and readiness<br/>/api/health, /api/health/ready]
  end

  subgraph Domain["Domain modules (IMPLEMENTED unless noted)"]
    AUTHM[auth<br/>sessions, actor resolution]
    AUTHZ[authz<br/>permission matrix, ownership]
    OPP[opportunities<br/>registry, public reads]
    DISC[discovery<br/>sources, retrieval, extraction, dedupe]
    REVIEWM[review<br/>grants, evidence, verification, lifecycle]
    ACCT[accounts<br/>profile, own documents]
    CONTACT[contact<br/>shared validation]
    CFG[config<br/>env contract]
    DB[(database<br/>Drizzle schema and repositories)]
  end

  subgraph Data["PostgreSQL 17 (IMPLEMENTED, local only)"]
    T1[(identity and orgs)]
    T2[(opportunities, providers, evidence)]
    T3[(discovery candidates, runs, changes)]
    T4[(review decisions, tasks, conflicts)]
    T5[(audit events, status history)]
  end

  subgraph Jobs["Background work (PARTIAL)"]
    J1[discovery-run CLI<br/>DISABLED by default]
    J2[review-sweep CLI<br/>material and freshness]
    J3[Scheduler<br/>PLANNED P18]
  end

  subgraph External["External services (all PLANNED or BLOCKED)"]
    EMAIL[Transactional email<br/>outbox only]
    STORE[Object storage<br/>no adapter]
    PAY[Paystack / Flutterwave<br/>mode detection only]
    AI[AI provider<br/>no interface call site]
    FUNDER[Funder websites<br/>never fetched]
  end

  B --> P --> PUB
  B --> P --> ACC
  B --> P --> AUTHAPI
  B --> P --> REV
  API --> P --> HEALTH
  PUB --> OPP
  ACC --> ACCT
  AUTHAPI --> AUTHM
  REV --> REVIEWM
  OPP --> DB
  DISC --> DB
  REVIEWM --> DB
  ACCT --> DB
  CONTACT --> EMAIL
  AUTHM --> EMAIL
  DB --> T1
  DB --> T2
  DB --> T3
  DB --> T4
  DB --> T5
  J1 --> DISC
  J2 --> REVIEWM
  J3 -.-> J1
  J3 -.-> J2
  DISC -.->|HTTPS, SSRF-checked| FUNDER
  REVIEWM -.-> STORE
  ACC -.-> STORE
  PAY -.->|webhooks| ACC
  AI -.->|advisory only| DISC
  REVIEWM --> AUTHZ
  ACC --> AUTHZ
  AUTHM --> AUTHZ
```

Solid arrows are implemented calls. Dotted arrows are boundaries that exist as interfaces, flags
or placeholders — not working integrations.

## 3. Functional boundaries

The brief asks for six separated surfaces. Each is separated by route group, guard and permission,
not only by convention.

| Boundary              | Routes                                                                                                                                | Guard                                                                | State                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------- |
| Public application    | `/`, `/about`, `/how-it-works`, `/who-we-serve`, `/for-*`, `/opportunities`, `/opportunities/[slug]`, `/terms`, `/privacy`, `/status` | none; published-only reads                                           | IMPLEMENTED, TESTED                          |
| Authenticated user    | `/account`, `/api/account/*`, `/login`, `/register`, `/verify-email`, `/forgot-password`, `/reset-password`                           | `getActor()` on every private read; ownership checks in repositories | IMPLEMENTED, TESTED                          |
| Organisation          | organisation tables, membership roles, `/api/account` organisation endpoints                                                          | membership + role matrix                                             | PARTIAL (no organisation UI, no invitations) |
| Administrative        | none                                                                                                                                  | none                                                                 | PLANNED P15                                  |
| Reviewer              | `/review`, `/review/[subjectType]/[id]`                                                                                               | reviewer grant + per-action permission                               | IMPLEMENTED, TESTED                          |
| Internal operations   | `scripts/*`, `/api/health`, `/api/health/ready`                                                                                       | CLI flags, `SystemContext` purposes, no public mutation              | IMPLEMENTED                                  |
| External integrations | none live                                                                                                                             | —                                                                    | PLANNED / BLOCKED                            |

`/review` is the only internal surface with a UI, and it is `noindex` and excluded from the
sitemap.

## 4. Authentication architecture

- Auth.js v5 credentials provider. Passwords hashed with Argon2id.
- Sessions live in `auth_sessions`; the cookie carries a session id, not a user id.
- `getActor()` is the only way to obtain an `Actor`. It reloads the row and checks revocation,
  absolute expiry, idle expiry, account status and email verification on every request.
- Registration requires an email transport; without one it is refused rather than faked.
- Account lockout after repeated failures; identical responses for unknown users.

State: IMPLEMENTED, TESTED. No MFA, no SSO, no passkeys, no session list UI — PLANNED.

## 5. Authorisation architecture

- `Actor` (session-derived) or `SystemContext` (server-built, purpose-scoped) on every private
  repository call.
- Six system purposes: `authentication`, `account_lifecycle`, `authorisation`,
  `background_job`, `admin_console`, `discovery`. Each repository narrows the list it accepts, so
  `discovery` cannot accept evidence or publish.
- Organisation roles: owner, admin, member, viewer, with a matrix that prevents a member from
  granting at or above their own level and protects the last owner.
- Reviewer authority is a grant (`reviewers`, `reviewer_permissions`), not a role, and is
  provisioned by CLI only.
- Database constraints independently refuse a published record without `published_at` and a
  verified record without a human actor.

State: IMPLEMENTED, TESTED. No admin role yet — PLANNED P15.

## 6. Tenancy and the account model

Distinct concepts, deliberately not merged:

| Concept                   | Table                             | Meaning                                                        |
| ------------------------- | --------------------------------- | -------------------------------------------------------------- |
| User identity             | `users`                           | A person who can sign in                                       |
| Applicant profile         | `applicant_profiles`              | The applicant's declared attributes (type, country, interests) |
| Organisation identity     | `organisations`                   | A legal or informal entity applying for funding                |
| Organisation membership   | `organisation_members`            | Which users act for which organisation, in which role          |
| Organisation verification | (planned)                         | A claim about the organisation that a reviewer has checked     |
| Subscription              | (planned)                         | A commercial plan attached to a user or organisation           |
| Eligibility               | `opportunities` + reference joins | Whether an applicant type or country may apply                 |

A user may belong to many organisations; an organisation may have many users. Creating an account
never verifies an organisation, and membership never implies eligibility.

State: PARTIAL. Tables and role enforcement exist; invitations, organisation UI, verification
evidence and subscriptions do not.

## 7. Opportunity data architecture

The catalogue is the product's core asset. Its shape is described in
[`OPPORTUNITY_DATA_GOVERNANCE.md`](OPPORTUNITY_DATA_GOVERNANCE.md). Architecturally:

- `opportunities` is the canonical record; `funding_providers` is the funder registry.
- Provenance lives in `opportunity_sources` (URL, retrieval time, reliability, last successful
  check) and `opportunity_evidence` (claim kind, value, excerpt, reviewer decision).
- Discovery writes candidates into `discovery_candidates`, never into `opportunities` directly,
  except as drafts.
- Review writes decisions into append-only tables and transitions the record through the lifecycle.
- Public reads are filtered to `published` and to records whose closing date has not passed.

## 8. Verification architecture

```
discovered → draft → pending_review → verified → published → expired
                                                      ↘ suspended (material change)
                                                      ↘ withdrawn (funder pulls it)
                        ↘ rejected                                  ↘ archived
```

A record reaches `verified` only through a reviewer grant, a seven-item checklist backed by
accepted claims, and no open conflict. It reaches `published` only through a separate permission
and a source check no older than 60 days. Machine contexts are refused for both states.

## 9. AI boundary

No AI provider is configured and no call site exists. The intended boundary: a provider-independent
interface, used for extraction and summarisation, with every output stored as a _claim_ that a
human must accept. AI output can never satisfy a checklist item, never move a status and never
publish. Usage monitoring is planned with the first provider.

## 10. Payment boundary

`src/modules/config/payments.ts` detects configured providers and their mode. Live keys are
rejected unless `BILLING_LIVE_ENABLED=true` and an approval is recorded. No charge, refund,
subscription or webhook handler exists. Paystack and Flutterwave are named because the brief names
them; neither has been contacted.

## 11. Document storage architecture

Tables for document metadata exist. No upload endpoint, no bucket, no signed URL, no malware
scanning. The intended design: private bucket, server-side authorisation before issuing a
short-lived signed URL, metadata and checksum in PostgreSQL, retention policy per document
category. See `docs/security/SECURITY_POLICY.md` §7.

## 12. Notification architecture

Email transport interface with `none` and `outbox`. No notifications, reminders, digests or saved
searches. Planned with P12.

## 13. Integration architecture

| Integration                  | State                            | Guard                                                                                 |
| ---------------------------- | -------------------------------- | ------------------------------------------------------------------------------------- |
| Funder websites (HTTP fetch) | IMPLEMENTED, disabled by default | `DISCOVERY_ENABLED` + `DISCOVERY_ALLOW_NETWORK`, SSRF-safe client, allow-listed hosts |
| Curated CSV/JSON import      | IMPLEMENTED                      | CLI, draft-only                                                                       |
| Partner API adapters         | INTERFACE ONLY                   | registry is empty                                                                     |
| Payments                     | MODE DETECTION ONLY              | live-key guard                                                                        |
| Email                        | OUTBOX ONLY                      | refused in production                                                                 |
| Storage                      | NONE                             | —                                                                                     |
| AI                           | NONE                             | —                                                                                     |

Every outbound integration is opt-in, reports its state honestly in `/api/health/ready`, and fails
closed when unconfigured.

## 14. Audit logging

`audit_events` is append-only and records actor type, actor id, entity, event type, request id and
redacted metadata. Status history and review decisions have their own append-only tables with
triggers. Audit writes for review flows happen inside the domain transaction; other call sites
write after commit (recorded risk R-100).

## 15. Monitoring and observability

- Structured JSON logs with redaction of secret-shaped keys.
- Request ids propagated from the edge.
- `/api/health` (liveness) and `/api/health/ready` (readiness with per-subsystem state).
- `/status` publishes the readiness report to anonymous callers, by design, with no secret values.

No error tracker, no metrics backend, no alerting. Planned with deployment.

## 16. Deployment architecture

None exists. No hosting account, no cloud database, no domain, no deploy workflow. The intended
target and its open decisions are in
[`docs/operations/DEPLOYMENT_STRATEGY.md`](../operations/DEPLOYMENT_STRATEGY.md).

## 17. Known architectural gaps

| Gap                        | Effect                                                        | Stage |
| -------------------------- | ------------------------------------------------------------- | ----- |
| No scheduler               | Discovery and sweeps only run when a person runs them         | P18   |
| Process-local rate limiter | Limits reset per instance and are not shared                  | P17   |
| No admin console           | Registry and discovery are CLI/service operations             | P15   |
| No object storage          | Documents are metadata only                                   | P11   |
| No notification delivery   | Users are not told when review or application work is waiting | P12   |
| No search ranking          | Catalogue search is `ILIKE`                                   | P09   |
| No organisation UI         | Tenancy exists in the data model and API only                 | P07+  |
| No observability backend   | Failures are visible only in logs                             | P18   |
