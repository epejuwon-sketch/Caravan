# Product roadmap

Two numbering systems exist and must not be confused:

- the **owner programme**, ten prompts, of which this is 02/10;
- the **repository roadmap**, stages P02–P21 in `CARAVAN_IMPLEMENTATION_ROADMAP.md`, of which P02–P08
  are delivered.

This document works in milestones (M1–M9) and maps each to both. The mapping of owner prompts 03–10
to repository stages is a **proposal**; it will be replaced by the owner's actual prompt text as each
arrives.

## 1. Milestones

| Milestone | Name                                         | Repository stages               | Proposed owner prompt | Launch-critical |
| --------- | -------------------------------------------- | ------------------------------- | --------------------- | --------------- |
| M1        | Verified Nigerian catalogue                  | P09, P10 (search + eligibility) | 03/10                 | Yes             |
| M2        | Preparation and application workflow         | P11, P12                        | 04/10                 | Yes             |
| M3        | Commercial infrastructure                    | P13, P14                        | 05/10                 | Yes             |
| M4        | Administration and operations                | P15                             | 06/10                 | Yes             |
| M5        | Marketing, security and compliance hardening | P16, P17                        | 07/10                 | Yes             |
| M6        | Reliability, jobs and observability          | P18                             | 08/10                 | Yes             |
| M7        | Frontend completion and accessibility        | P19                             | 09/10                 | Yes             |
| M8        | Deployment and launch gate                   | P21                             | 10/10                 | Yes             |
| M9        | UK expansion                                 | P20                             | Post-launch           | No              |
| M10       | Wider Africa and institutional products      | P20+                            | Post-launch           | No              |

## 2. M1 — Verified Nigerian catalogue

**Features.** Weighted full-text search with facets (sector, instrument, geography, applicant type,
deadline window); eligibility profiles per applicant type; four-outcome assessment with reasons;
saved searches; catalogue SEO; source registration and review of the first 20–40 Nigerian sources;
`tender`/`procurement` types and `contract` instrument added.

**Dependencies.** P08 review workflow (done); a staffed reviewer; owner approval to contact sources.

**Technical.** `pg_trgm` and weighted `tsvector`; new enums via migration; profile tables; assessment
stored with profile version; query indexes; cache headers.

**Operational.** Source recruitment and a written source policy per source; reviewer training;
a published correction process.

**Risks.** No supply (highest); reviewer throughput; scope creep into a full matching engine.

**Acceptance.** 25 verified, currently open Nigerian opportunities, all with accepted evidence for
availability; search returns correct results for instrument and geography filters; an ineligible
profile returns "ineligible" with reasons; a stale opportunity disappears from results.

**Metrics.** Verified opportunities live; median days since last check; search-to-save conversion.

## 3. M2 — Preparation and application workflow

**Features.** Document library with versions, expiry and organisation sharing; private storage with
signed URLs; checklists derived from opportunity requirements; application workspaces with stages;
notifications and reminders; saved-search alerts.

**Dependencies.** M1; object storage provider; email provider.

**Technical.** Storage adapter, upload validation and scanning, signed URL issuance after an
authorisation check, notification queue, idempotent sends.

**Operational.** Malware scanning policy; retention classes; support scripts for "my upload failed".

**Risks.** Document breach (highest severity in the product); storage cost; email deliverability.

**Acceptance.** A cross-account document access attempt is refused and tested; an expired certificate
is flagged; a reminder is delivered once and only once; a missing mandatory document blocks "ready".

**Metrics.** Checklist completion rate; application workspace usage; reminder delivery rate.

## 4. M3 — Commercial infrastructure

**Features.** Plans and entitlements enforced server-side; subscription state machine; sandbox
Paystack and Flutterwave; verified webhooks with idempotency; invoices; reconciliation report; live
billing hard-disabled until approved.

**Dependencies.** M2 (a workflow worth paying for); approved pricing; provider accounts.

**Technical.** Entitlement checks in services, not views; webhook signature verification; replay
protection; provider-confirmed state only.

**Operational.** Refund policy; dunning; finance reconciliation cadence.

**Risks.** Charging the wrong amount; duplicate charges on webhook replay; tax treatment.

**Acceptance.** No subscription is marked active without a provider-confirmed event; a replayed
webhook does not double-apply; entitlement limits return a clear upgrade path.

**Metrics.** Trial-to-paid conversion; involuntary churn; payment success rate.

## 5. M4 — Administration and operations

**Features.** Admin console with separated duties; source management; review queue dashboards; user
and organisation management; subscription oversight; fraud reports; audit log viewer; country
configuration; staff permissions.

**Dependencies.** M1–M3.

**Technical.** Admin permission matrix; every action audited with reason; support access gated and
recorded.

**Operational.** Staff onboarding; separation-of-duties policy; escalation path.

**Risks.** Over-broad admin power; support access misuse.

**Acceptance.** A financial admin cannot publish an opportunity; a support admin cannot see documents
without a recorded reason; every admin action appears in the audit log with actor and reason.

**Metrics.** Review turnaround; open fraud reports; admin action volume by role.

## 6. M5 — Marketing, security and compliance hardening

**Features.** Consent-gated analytics; structured data; content programme; privacy notice and terms
reviewed by counsel; data export and erasure; retention enforcement; MFA for privileged accounts;
shared rate limiter; penetration-test remediation.

**Dependencies.** M1–M4; counsel.

**Risks.** Claiming compliance prematurely; analytics leaking personal data.

**Acceptance.** No analytics cookie fires before consent; erasure removes personal data but preserves
the audit trail of a listing's provenance; privileged accounts require a second factor.

## 7. M6 — Reliability, jobs and observability

**Features.** Scheduler for discovery and sweeps; error tracking; uptime checks; alerting; job
dashboards; backup verification.

**Acceptance.** A failed discovery run alerts within minutes; a failed migration blocks deploy; a
restore drill completes within the documented target.

## 8. M7 — Frontend completion

**Features.** Consolidation of the public and applicant surfaces; responsive verification from 320 px;
WCAG 2.2 AA remediation; performance budget.

**Constraint.** No redesign is moved ahead of this milestone; earlier milestones make only functional
UI changes.

**Acceptance.** Automated accessibility checks pass on every public route; no horizontal overflow at
320 px; Lighthouse performance budget met on a throttled connection.

## 9. M8 — Deployment and launch gate

**Features.** Production hosting, managed database with PITR, secrets management, deploy workflow,
smoke tests, incident runbook.

**Acceptance.** Every item in `docs/operations/DEPLOYMENT_STRATEGY.md` §12 is ticked, including one
opportunity verified end to end by a human in production.

## 10. M9 — UK expansion

**Features.** Country profile, UK sources, GBP, UK entity types, UK privacy notice, UK payment rail.

**Gate.** All conditions in `GLOBAL_EXPANSION_STRATEGY.md` §7.

## 11. M10 — Wider Africa and institutional products

**Features.** Additional country profiles; institutional reporting; API access; funder-side intake.

**Gate.** Evidenced demand, not a plan.

## 12. Essential versus ambition

| Essential for first launch (M1–M8)          | Ambition (M9+)                        |
| ------------------------------------------- | ------------------------------------- |
| Verified Nigerian catalogue with provenance | Multi-country catalogue               |
| Eligibility assessment with reasons         | ML-ranked matching                    |
| Document library with expiry                | AI-assisted drafting                  |
| Application tracking and reminders          | Direct submission into funder systems |
| Plans, entitlements, sandbox payments       | Live payments in multiple currencies  |
| Admin console with separated duties         | Funder-side programme management      |
| Accessibility and responsive completion     | Native mobile apps                    |
| Deployment with backups and alerts          | Public API and data products          |
| Privacy and security hardening              | SSO, SCIM, advanced audit export      |

## 13. Sequencing logic

1. **Supply before demand tooling.** A workflow around an empty catalogue sells nothing.
2. **Verification before scale.** Adding sources faster than reviewers can verify them destroys the
   product's only claim.
3. **Workflow before billing.** Charging before there is recurring value produces refunds.
4. **Admin before growth.** Without oversight, a bad listing or a bad actor cannot be corrected.
5. **Hardening before launch.** Security and privacy defects found after launch are incidents.
6. **Deployment last, deliberately.** The launch gate exists so that "deployed" means "ready", not
   "reachable".
