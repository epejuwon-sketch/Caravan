# CARAVAN — Capability Register

| Field | Value |
|---|---|
| Document | CARAVAN_CAPABILITY_REGISTER.md |
| Baseline commit | `041943ae7f4ee060ec1ca39ee1985b4d95f97a96` |
| Baseline date | 2026-12-03 |
| Evidence source | `git ls-tree -r HEAD` → `README.md` only; GitHub API repo size 0 KB; 1 commit |
| Status vocabulary | IMPLEMENTED · TESTED · VERIFIED · PARTIALLY_IMPLEMENTED · SIMULATED · BLOCKED · NOT_IMPLEMENTED |

## How to read this register

- **Status** describes reality at the baseline commit, not intent.
- **Evidence** is what was observed. "No code" is shorthand for: the repository tree contains only `README.md`.
- **Milestone** is the roadmap prompt in which the capability is expected to become IMPLEMENTED.
- A capability becomes **VERIFIED** only when a browser test or manual acceptance run has exercised it end-to-end against a deployed environment. Unit tests alone yield **TESTED**, never VERIFIED.

## Summary

| Status | Count |
|---|---|
| IMPLEMENTED | 0 |
| TESTED | 0 |
| VERIFIED | 0 capabilities (repository baseline facts are verified in the ledger, not as capabilities) |
| PARTIALLY_IMPLEMENTED | 0 |
| SIMULATED | 0 |
| BLOCKED | 8 (blocked capability dependencies B-01…B-08) |
| NOT_IMPLEMENTED | 87 |

Total capability rows: 95. Counts exclude the blocked-dependency table, which lists prerequisites rather than capabilities.

## Platform foundation

| ID | Capability | Status | Evidence | Milestone |
|---|---|---|---|---|
| F-01 | Application scaffold / build system | NOT_IMPLEMENTED | No `package.json`, no framework config | P02 |
| F-02 | Environment configuration contract | NOT_IMPLEMENTED | No `.env.example` | P02 |
| F-03 | CI pipeline (lint, typecheck, test, build) | NOT_IMPLEMENTED | No `.github/workflows` | P02 |
| F-04 | Database schema & migrations | NOT_IMPLEMENTED | No schema, no migration files, no ORM | P04 |
| F-05 | Background job runner / scheduler | NOT_IMPLEMENTED | No worker, cron or queue | P18 |
| F-06 | Object storage for user files | NOT_IMPLEMENTED | No storage config or SDK | P11 |
| F-07 | Observability (logs, errors, uptime) | NOT_IMPLEMENTED | No logging or monitoring code | P18 |
| F-08 | Backup & restore | NOT_IMPLEMENTED | No database exists | P17 |
| F-09 | Repository governance (protection, scanning, licence, security policy) | NOT_IMPLEMENTED | No `LICENSE`, `SECURITY.md`, `.gitignore`, `.github/`; branch protection unverified (API 403) | P02 |

## Identity, accounts and organisations

| ID | Capability | Status | Evidence | Milestone |
|---|---|---|---|---|
| I-01 | User registration and login | NOT_IMPLEMENTED | No auth code or dependency | P05 |
| I-02 | Email verification and password/magic-link recovery | NOT_IMPLEMENTED | No auth code | P05 |
| I-03 | Session management and cookie security | NOT_IMPLEMENTED | No session mechanism | P05 |
| I-04 | Multi-factor authentication | NOT_IMPLEMENTED | No MFA code | P05 |
| I-05 | Role-based access control | NOT_IMPLEMENTED | No roles, policies or guards | P05 |
| I-06 | Organisation / tenant model | NOT_IMPLEMENTED | No organisation entity | P05 |
| I-07 | Organisation membership and invitations | NOT_IMPLEMENTED | No membership entity | P05 |
| I-08 | Individual applicant profile | NOT_IMPLEMENTED | No profile entity | P05 |
| I-09 | Organisation profile (entity type, sector, size, turnover, geography) | NOT_IMPLEMENTED | No profile entity | P05 |
| I-10 | Account deletion / data export | NOT_IMPLEMENTED | No data subject tooling | P17 |

## Opportunity intelligence

| ID | Capability | Status | Evidence | Milestone |
|---|---|---|---|---|
| O-01 | Opportunity data model (canonical field contract) | NOT_IMPLEMENTED | No schema | P04 |
| O-02 | Funder / funding-organisation registry | NOT_IMPLEMENTED | No schema | P04 |
| O-03 | Opportunity lifecycle state machine (DISCOVERED → UNDER_REVIEW → VERIFIED → PUBLISHED → EXPIRED/WITHDRAWN) | NOT_IMPLEMENTED | No code | P06 |
| O-04 | Provenance capture (manual, curated feed, partner API, crawler, AI-assisted) | NOT_IMPLEMENTED | No code | P07 |
| O-05 | Source registry with domain allow-list | NOT_IMPLEMENTED | No code | P07 |
| O-06 | Manual curation / admin entry | NOT_IMPLEMENTED | No admin surface | P06 |
| O-07 | Curated feed / partner API ingestion | NOT_IMPLEMENTED | No integration code | P07 |
| O-08 | Automated crawling / discovery | NOT_IMPLEMENTED | No crawler | P07 (later) |
| O-09 | AI-assisted discovery (advisory only) | NOT_IMPLEMENTED | No model integration | P07 (gated) |
| O-10 | Deduplication across sources | NOT_IMPLEMENTED | No code | P07 |
| O-11 | Evidence snapshotting (content hash + archived copy) | NOT_IMPLEMENTED | No code | P08 |
| O-12 | Human verification workflow and reviewer sign-off | NOT_IMPLEMENTED | No code | P08 |
| O-13 | Source re-check / staleness detection | NOT_IMPLEMENTED | No scheduler | P08 |
| O-14 | Expiry and withdrawal handling | NOT_IMPLEMENTED | No scheduler, no states | P08 |
| O-15 | Verification audit trail | NOT_IMPLEMENTED | No audit log | P08 |
| O-16 | Public opportunity listing | NOT_IMPLEMENTED | No pages | P06/P09 |
| O-17 | Search (full text) | NOT_IMPLEMENTED | No search layer | P09 |
| O-18 | Faceted filtering (geography, sector, eligibility, amount, deadline) | NOT_IMPLEMENTED | No query layer | P09 |
| O-19 | Saved searches and alerts | NOT_IMPLEMENTED | No code | P12 |
| O-20 | Eligibility matching (explainable, deterministic) | NOT_IMPLEMENTED | No code | P10 |

## Application workflow

| ID | Capability | Status | Evidence | Milestone |
|---|---|---|---|---|
| A-01 | Application tracker (per opportunity, per organisation) | NOT_IMPLEMENTED | No application entity | P11 |
| A-02 | Application stages and status history | NOT_IMPLEMENTED | No code | P11 |
| A-03 | Readiness checklist generated from opportunity requirements | NOT_IMPLEMENTED | No code | P10 |
| A-04 | Readiness scoring with explanations | NOT_IMPLEMENTED | No code | P10 |
| A-05 | Document upload | NOT_IMPLEMENTED | No upload path | P11 |
| A-06 | Document storage with tenant isolation | NOT_IMPLEMENTED | No storage | P11 |
| A-07 | Upload validation (MIME, size, extension, malware scan) | NOT_IMPLEMENTED | No pipeline | P11 |
| A-08 | Document versioning and retrieval via signed URLs | NOT_IMPLEMENTED | No code | P11 |
| A-09 | Document expiry / retention enforcement | NOT_IMPLEMENTED | No policy in code | P17 |
| A-10 | Deadlines and reminders | NOT_IMPLEMENTED | No scheduler | P12 |

## Notifications and communication

| ID | Capability | Status | Evidence | Milestone |
|---|---|---|---|---|
| N-01 | Transactional email transport | NOT_IMPLEMENTED | No email provider | P12 |
| N-02 | Email templates and versioning | NOT_IMPLEMENTED | No templates | P12 |
| N-03 | In-app notification centre | NOT_IMPLEMENTED | No code | P12 |
| N-04 | Notification preferences and suppression | NOT_IMPLEMENTED | No code | P12 |
| N-05 | SMS / WhatsApp channel | NOT_IMPLEMENTED | No integration | Post-launch |

## Commercial

| ID | Capability | Status | Evidence | Milestone |
|---|---|---|---|---|
| C-01 | Plan catalogue (Free, $19, $49, $99, $249, Custom) | NOT_IMPLEMENTED | No plan model; prices are unconfirmed intentions | P13 |
| C-02 | Entitlements and feature gating | NOT_IMPLEMENTED | No code | P13 |
| C-03 | Subscription lifecycle (trial, active, past-due, cancelled) | NOT_IMPLEMENTED | No code | P13 |
| C-04 | Paystack integration (sandbox) | NOT_IMPLEMENTED | No SDK, keys, routes or webhooks | P14 |
| C-05 | Flutterwave integration (sandbox) | NOT_IMPLEMENTED | No SDK, keys, routes or webhooks | P14 |
| C-06 | Webhook signature verification and idempotency | NOT_IMPLEMENTED | No webhook endpoints | P14 |
| C-07 | Payment mode guard (test vs live) | NOT_IMPLEMENTED | No code | P14 |
| C-08 | Invoices / receipts / reconciliation | NOT_IMPLEMENTED | No billing records | P14 |
| C-09 | Live billing activation gate | NOT_IMPLEMENTED | No code, no approval record | P21 |

## Administration

| ID | Capability | Status | Evidence | Milestone |
|---|---|---|---|---|
| AD-01 | Admin authentication and MFA | NOT_IMPLEMENTED | No admin surface | P15 |
| AD-02 | Opportunity management UI | NOT_IMPLEMENTED | No UI | P15 |
| AD-03 | Source verification console | NOT_IMPLEMENTED | No UI | P15 |
| AD-04 | User & organisation management | NOT_IMPLEMENTED | No UI | P15 |
| AD-05 | Application readiness oversight | NOT_IMPLEMENTED | No UI | P15 |
| AD-06 | Subscription management | NOT_IMPLEMENTED | No UI | P15 |
| AD-07 | Marketing oversight | NOT_IMPLEMENTED | No UI | P16 |
| AD-08 | Audit log viewer | NOT_IMPLEMENTED | No audit log | P15 |
| AD-09 | Geographic expansion controls | NOT_IMPLEMENTED | No code | P20 |
| AD-10 | Platform configuration / feature flags | NOT_IMPLEMENTED | No code | P15 |
| AD-11 | Security monitoring dashboard | NOT_IMPLEMENTED | No code | P15/P17 |

## Growth, quality and operations

| ID | Capability | Status | Evidence | Milestone |
|---|---|---|---|---|
| G-01 | Marketing site / landing pages | NOT_IMPLEMENTED | No pages | P03 |
| G-02 | SEO (metadata, sitemap, structured data) | NOT_IMPLEMENTED | No pages | P03 |
| G-03 | Analytics with consent gate | NOT_IMPLEMENTED | No analytics code | P16 |
| G-04 | Product event schema | NOT_IMPLEMENTED | No code | P16 |
| G-05 | Accessibility conformance (WCAG 2.2 AA) | NOT_IMPLEMENTED | No UI | P19 |
| G-06 | Responsive behaviour verification | NOT_IMPLEMENTED | No UI | P19 |
| G-07 | Automated unit/integration test suite | NOT_IMPLEMENTED | No test framework | P02 onward |
| G-08 | Browser end-to-end tests | NOT_IMPLEMENTED | No test framework | P03 onward |
| G-09 | Rate limiting and abuse protection | NOT_IMPLEMENTED | No code | P17 |
| G-10 | Audit logging infrastructure | NOT_IMPLEMENTED | No code | P04 |
| G-11 | Data protection compliance (NDPA, UK GDPR) | NOT_IMPLEMENTED | No policies, no registration evidence | P17/P20 |
| G-12 | Deployment environments and release process | NOT_IMPLEMENTED | No CI/CD, no hosting config | P02 |
| G-13 | Runbooks and incident response | NOT_IMPLEMENTED | No docs | P18 |

## Capabilities that are BLOCKED (not buildable yet)

| ID | Capability | Blocking dependency |
|---|---|---|
| B-01 | Any implementation | ADR-001 stack approval (audit §10.3 B1) |
| B-02 | Freebuff programme preservation | Source specification not located (B2) |
| B-03 | Repository hardening | Visibility and licence decisions (B3, B4) |
| B-04 | Market/currency configuration | Market order confirmation (B5) |
| B-05 | Data-protection programme | Entity, DPO and DPIA decisions (B6) |
| B-06 | Staging deployment | Hosting and provider accounts (B7) |
| B-07 | AI-assisted discovery | Scope decision (B8) |
| B-08 | Live payments | Legal + provider + operational readiness (P21 gate) |

## Preservation notes

- **Frontend:** no frontend exists, so nothing is at risk of premature consolidation. The roadmap still defers comprehensive design consolidation, responsive verification and accessibility remediation to P19.
- **E.V. / ULTRON:** untouched. Verified by repository scope; only the CARAVAN working tree was written to.
- **Data:** none existed, so none was deleted, migrated or altered.
