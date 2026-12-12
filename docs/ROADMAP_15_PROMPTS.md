# CARAVAN — 15-Milestone Delivery Roadmap

Each milestone extends the existing implementation. No milestone restarts the project, replaces the
stack without a recorded decision, or rebuilds a completed module. Every milestone ends with
format, lint, typecheck, unit, integration, browser and production-build verification, plus an
honest report of what is and is not working.

| #   | Milestone                                                         | Builds on | Primary outcome                                                                       |
| --- | ----------------------------------------------------------------- | --------- | ------------------------------------------------------------------------------------- |
| 1   | Master foundation, product architecture and engineering baseline  | —         | Documented, tested foundation; domain model; permission model; honest public shell    |
| 2   | Identity, authentication, organisations, roles and permissions    | 1         | Real sign-in, sessions, organisation membership lifecycle, enforced route protection  |
| 3   | Opportunity database, taxonomy and eligibility model              | 1         | Admin-grade opportunity CRUD, category/funding taxonomy, structured eligibility       |
| 4   | Public catalogue, search and discovery                            | 3         | Full-text search, advanced filters, pagination, shareable URLs (complete)             |
| 5   | Ingestion, source verification and provenance                     | 3         | Source registry, ingestion pipeline, verification queue, duplicate and fraud checks   |
| 6   | AURIELA funding intelligence assistant                            | 3, 4      | Provider-agnostic assistant with citations, fact/suggestion separation and guardrails |
| 7   | Eligibility matching and personalised recommendations             | 3, 4, 6   | Profile-driven matching, explainable eligibility gaps                                 |
| 8   | Application workspace, deadlines and documents                    | 2, 3      | Application tracking, checklists, deadlines, validated private uploads                |
| 9   | Organisation dashboards, reviewer tools and administration        | 2, 5, 8   | Org dashboards, internal review workflow, platform admin console, audit viewer        |
| 10  | Funding-provider, institutional and partner portals               | 3, 9      | Provider self-service listings, institutional workspaces, partner access              |
| 11  | Subscription architecture, billing and monetisation               | 1, 2, 9   | Real plans, entitlements, payment provider, invoices, usage limits                    |
| 12  | Analytics, reporting and opportunity intelligence                 | 5, 9, 11  | Aggregate analytics, funder reporting, data-quality intelligence                      |
| 13  | Secure A.E. integration and connected administration              | 1, 9      | Scoped integration API, proposed actions, credential management, honest health status |
| 14  | Security hardening, performance, automation and responsive polish | all       | Nonce CSP, rate limiting, load/perf work, CI automation, accessibility polish         |
| 15  | Full-system audit, release verification and launch readiness      | all       | End-to-end audit, penetration test remediation, launch decision with evidence         |

## Milestone details

### 1 — Foundation (complete)

Repository audit, product requirements, architecture decision record, module structure, domain
model (18 tables), migration and seed tooling, permission model with organisation isolation, honest
public catalogue and status panel, formatting/linting/type standards, unit + integration + browser
tests, documentation and engineering rules.

### 2 — Identity and organisations (complete)

Authentication with Argon2id passwords, opaque server-side sessions (hash-at-rest, idle plus
absolute expiry, revocation on password change/reset/deactivation), email verification and password
reset tokens, CSRF double-submit protection, database-backed rate limiting, organisation creation,
memberships, invitations (bound to the invited address, single pending invitation, 7 day expiry),
role changes with last-owner protection, ownership transfer, route and service guards using the
existing permission matrix, platform-owner bootstrap CLI, audit events for every identity action,
account and organisation UI, and integration plus browser coverage.

Deliberate limits carried forward: no email provider (messages only reach `dev_email_outbox` when
explicitly enabled), no 2FA/SSO, and no administration console for suspension until milestone 9.

### 3 — Opportunity database and taxonomy (complete)

Funding intelligence data model: seventeen funding types with operator-managed definitions, a
funding model and certainty vocabulary, exact-decimal amounts with per-record currency, fixed or
range awards, equity, interest, repayment and disbursement terms, programme budgets, award counts,
funding duration, multi-country geography and IANA deadline zones. Structured eligibility rules
(category, statement, explanation, JSON value, mandatory or exclusion) validated against a closed
vocabulary. A pure lifecycle state machine with computed publication blockers, append-only
`opportunity_revisions`, verification records, revalidation of published records on critical edits,
withdrawal with a required reason and an expiry sweep. Staff queue, record form, eligibility editor,
history and taxonomy management pages, guarded by new create/update/verify/approve/moderate/taxonomy
capabilities.

Deliberate limits carried forward: providers and sources are not yet manageable in the UI (milestone
5/10), eligibility values are stored but not evaluated (milestone 7), and expiry is a manual action
until the automation milestone.

### 4 — Public catalogue and discovery (complete)

Full-text search over a generated weighted `tsvector` with a GIN index; filters for funding type,
category, country, region, applicant type, funding model, provider, currency, award range, deadline
window and derived availability; four sort orders plus relevance; pagination with a real total;
shareable, canonical URLs; verified-only visibility; and a detail page that names what the record
does not state.

Deliberate limits carried forward: saved searches and saved opportunities are milestone 8;
facets do not yet show counts; mid-word matching has no trigram index because PGlite lacks
`pg_trgm`; providers and sources are still not manageable in the UI (milestone 5/10).

### 5 — Ingestion and source verification (complete)

Source registry with verification records and an official-designation rule; bounded retrieval
(public hosts only, pinned DNS, size/time caps, no redirect chasing); JSON feed, RSS/Atom and HTML
extraction that copies what the source states and names what it does not; advisory duplicate scoring;
a review queue where a reviewer imports a record as an ordinary draft, merges it into an existing
record, or rejects it with a reason; per-attempt retrieval history, job queue, audit events, and a
`npm run ingest:run` CLI for schedulers.

Deliberate limits carried forward: retrieval runs on an operator's schedule because there is no
background worker; extraction is limited to the documented shapes (no JS rendering, no PDF parsing);
staleness detection for published records is milestone 12; provider self-service submission is
milestone 10.

### 6 — AURIELA (complete)

`FundingIntelligenceProvider` with a single `gemini` adapter, server-side credentials, retrieval over
`publicVisibilityConditions` only, validated citations, five separately labelled answer blocks,
conversation and message persistence with audit rows, per-user rate limits and honest unavailability.
See `docs/AURIELA.md`.

Commercial launch 05 extends the same module rather than replacing it: natural-language search now
reads a deadline window, an award bound (only with a stated currency), a sector and a business stage;
each retrieved record is assessed by the existing eligibility engine and ranked deterministically,
with the status, reasons and unmet requirement labels shown on the card; and when no provider is
configured the assistant answers from the catalogue with an explicit label instead of refusing.

### 7 — Eligibility matching and personalised recommendations (complete)

Applicant profiles for people and organisations, each private to its scope and switchable for
matching. A pure evaluation engine that compares a profile against the structured requirements of
published, verified, non-expired records and returns one verdict per requirement — `met`, `not_met`,
`unknown` or `needs_review` — each with a stated reason. An outcome (`meets`, `unknown`,
`needs_review`, `conflicts`) and a coverage score that never penalises an unstated field. Ranked
matches, requirement-by-requirement explanations, what is still open, an opt-in view of records the
profile does not meet, saved matches, and an AURIELA explanation grounded in the stored evaluation
rather than in the model's own judgement. See `docs/ELIGIBILITY.md`.

Deliberate limits carried forward: no relevance learning or free-text matching, no cross-currency
comparison (there is still no FX layer), document requirements are always reported as unverifiable,
and saved searches plus deadline reminders remain milestone 8.

### 8 — Application workspace

An application per published record, scoped to the applicant or to an organisation whose members
hold `org.applications.manage`. A checklist built only from the record's own stated requirements,
fingerprinted so later edits to the record are reported as drift instead of silently rewriting the
applicant's work, plus applicant tasks labelled as theirs. Deadlines shown in the provider's own
timezone. Private document uploads validated by content signature and stored outside the web root,
with versioning and deletion that removes the bytes. A status model that separates internal
preparation from recorded outcomes, and refuses to record a submission without the applicant's own
date and provider reference. An application-scoped AURIELA assistant that drafts, never submits.
See `docs/WORKSPACE.md`.

Deliberate limits carried forward: no submission integration of any kind, no malware scanning (the
interface says so), no scheduled reminders (`notifications` is a table with no sender yet), and no
per-application reviewer assignment — that arrives with milestone 9.

### 9 — Organisation and administration

**Complete.** Organisation dashboards with real aggregates over the organisation's own records, a
per-organisation reviewer criteria model, reviewer assignment, per-reviewer assessments, internal
notes and shared information requests, a state machine for the review, an activity log, in-app
notifications with an unread count, and read-only platform oversight of organisations and reviews.
See `docs/REVIEWS.md`.

Deliberate limits carried forward: a review produces an internal recommendation only — it never
changes the application status, never contacts the provider and is never presented as a funding
probability. Platform oversight sees summaries, membership and workflow state but never applicant
documents or personal records. Opportunity notifications are in-app; OLAJI security alerts may use the
configured email, SMS or paging channels (see `docs/OLAJI.md`, section 15). There is no
user suspension, no bulk administration and no organisation-merge tooling.

### 10 — Provider and partner portals

**Complete.** A provider is an ordinary organisation with a claimed `provider_accounts` record.
Provider members submit verification evidence, draft programmes from their own source, edit them,
attach eligibility requirements and submit for review; platform staff approve, reject, suspend,
reinstate or revoke the claim from `/admin/providers`. Providers see only applications to programmes
they own, keep internal notes, request information, message the applicant, assign reviewers, record a
decision and choose when to release it. Applicants see shared messages and released decisions on
their own application. An institution overview reports each organisation's own counts, and partner
grants share one programme or one application read-only, with revocation. A provider-scoped AURIELA
drafts summaries and messages that a human must copy. See `docs/PROVIDERS.md`.

Deliberate limits carried forward: the portal never publishes (platform verification still does),
there is no award confirmation or payout, no email delivery, no partner reporting beyond the shared
record, and no self-service provider suspension appeal.

### 11 — Subscriptions and billing

**Complete.** Seven-plan catalogue with integer minor-unit prices, a subscription lifecycle state
machine, an entitlement resolver that reads the subscription rather than the price list, invoice and
payment-attempt records, a narrow payment-provider contract with a Paystack adapter and a sandbox
adapter, signed webhooks with replay protection, server-side reconciliation, audit events committed
with each financial write, and billing surfaces for individuals, organisations and platform staff.
See `docs/BILLING.md`.

Deliberate limits carried forward: live payments are refused by code (`LIVE_MODE_SUPPORTED`), no
refund or proration engine, no automated dunning, no tax calculation, usage limits are enforced but
not invoiced, and no payment provider is configured in development, test or CI.

**Extended by Commercial Launch milestone 1 (pricing and entitlements).** The catalogue now carries
the approved prices and allowances, `/pricing` publishes them publicly with an honest
signed-out state, every allowance is enforced inside the transaction that owns the records,
per-period usage is metered in `usage_counters`/`usage_events`, `GET /api/account/usage` reports it,
and Contact Sales writes a rate-limited `sales_enquiries` row. See `docs/BILLING.md` sections 2, 4a
and 4b.

### 12 — Analytics and intelligence

**Complete.** Every figure is computed from live rows inside the viewer's permission. The public
catalogue report reuses the catalogue's own visibility rule; the applicant report is scoped to the
signed-in user; organisation and provider reports require membership or a verified claim; the
platform console requires `platform.analytics.read` and gates money behind
`platform.billing.manage`. Ranges are local-day, half-open UTC windows with explained fallbacks.
Aggregate breakdowns of other people's data suppress cohorts below five. Six CSV exports share the
screen permission check, neutralise spreadsheet formula prefixes, refuse oversized reports and write
an audit event. Data-quality rules run over published records and the ingestion queue. See
`docs/ANALYTICS.md`.

Deliberate limits carried forward: no scheduled report emails, no PDF output, no saved report
definitions, no historical snapshots, no forecasting or benchmarking, and no charting dependency —
bars and tables are server-rendered.

### 13 — A.E. integration

**Complete at the CARAVAN boundary.** The contract in
[AE_INTEGRATION_CONTRACT.md](AE_INTEGRATION_CONTRACT.md) is implemented and tested: integration
principals with an owning user, hashed bearer tokens with constant-time comparison, immediate
revocation, per-principal and per-capability rate limits, nonce replay protection, a platform kill
switch, a capability allowlist, and a human approval queue for every write. Payloads are hash-bound,
so an altered proposal cannot execute; approvals cannot be replayed and expire after 72 hours.
Every request, refusal and credential event is audited with `actor_type = 'integration'`.

AI containment: an agent's output is validated against a strict schema, authority-bearing fields
(`role`, `status`, `approved`, `token`, …) are refused and audited, and instruction-shaped free text
is flagged for the reviewer instead of being interpreted. Integration management is owner-only.

Deliberate limits carried forward: **A.E. is not connected** — no token exists for it; there is no
OAuth client-credentials flow, no outbound webhooks, and no refresh tokens. See
[AE_INTEGRATION.md](AE_INTEGRATION.md) for the operating runbook.

### 14 — Hardening and polish

Nonce-based CSP, rate limiting everywhere, performance budgets, accessibility audit, responsive
polish, CI automation, dependency and secret scanning.

### 15 — Launch readiness (complete)

Full-system audit, security review and remediation, performance verification, data-quality review,
operational runbooks, go/no-go decision with evidence.

Delivered: every gate re-run from a clean tree; the schema rebuilt from an empty database and
inspected directly (59 tables, 148 validated foreign keys, zero orphans, 112 check constraints, 194
indexes of which 101 unique, every table with a primary key); anonymous probes against a production
build (privileged routes redirect, `/api/v1/*` returns 401 for missing and forged tokens, the
payment webhook accepts nothing while unconfigured); a live preview walked as a visitor and as a
real registered account at phone and desktop widths; and four release-blocking defects fixed (a
second app-URL variable in the payment return path, raw camelCase plan keys shown on `/billing` and
on organisation analytics, and no operational health endpoint). `TRUSTED_PROXY_HOPS` is now
documented in `.env.example`.

The go/no-go decision, the evidence table and the remaining external dependencies are in
[RELEASE_READINESS.md](RELEASE_READINESS.md). The next programme (OLAJI — security and fraud
prevention) extends this tree; it does not rebuild it.

## Standing rules for every milestone

1. Inspect the repository and record the starting commit before changing anything.
2. Extend existing modules; do not fork or duplicate them.
3. Keep the permission matrix and organisation isolation intact.
4. Never publish unverified opportunities, never fabricate data, never claim an unverified
   integration.
5. Add tests for new behaviour and keep the full suite green.
6. Update documentation and `AGENTS.md` when conventions or architecture change.
