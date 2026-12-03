# CARAVAN — Risk Register

| Field | Value |
|---|---|
| Document | CARAVAN_RISK_REGISTER.md |
| Baseline commit | `041943ae7f4ee060ec1ca39ee1985b4d95f97a96` |
| Opened | 2026-12-03 |
| Review cadence | Every milestone gate, and on any security finding |

## Scoring

- **Severity** combines impact and likelihood: Critical / High / Medium / Low.
- **Likelihood**: Almost certain / Likely / Possible / Unlikely.
- **Status**: OPEN · MITIGATING · ACCEPTED · CLOSED · MONITORING.

---

## 1. Product-integrity risks (the existential ones)

| ID | Risk | Impact | Likelihood | Severity | Mitigation | Owner | Milestone | Status |
|---|---|---|---|---|---|---|---|---|
| R-01 | An unverified or fabricated opportunity is published, destroying user trust and potentially causing financial harm to applicants | Critical | Possible | **Critical** | Database constraint: `PUBLISHED` requires `VERIFIED` + human reviewer + source evidence + fresh `last_checked_at`; AI output capped at `DISCOVERED`; append-only transition audit; public "last checked" display | Product + Eng | P06, P08 | OPEN |
| R-02 | Expired opportunities remain live and users apply to closed programmes | High | Likely | **High** | Time-driven expiry job; hard public filter on closing date; reminder before closure; visible status badge | Eng | P08, P18 | OPEN |
| R-03 | Source drift: the funder changes terms after verification and CARAVAN shows stale facts | High | Almost certain | **High** | Scheduled re-check with content-hash diff; staleness SLA; automatic downgrade to `UNDER_REVIEW` on material change | Eng | P08, P18 | OPEN |
| R-04 | Duplicate opportunities from multiple sources confuse users and distort search | Medium | Likely | Medium | Deterministic dedupe keys (funder + normalised title + closing date) with a review queue for fuzzy matches | Eng | P07 | OPEN |
| R-05 | Eligibility matching gives wrong advice, causing wasted applications or false hope | High | Possible | **High** | Deterministic rules with cited reasons only; no generative claims; "guidance, not legal advice" disclosure; human review of rule coverage | Product | P10 | OPEN |
| R-06 | Legal exposure from presenting funding information as advice | High | Possible | **High** | Terms of service, explicit disclaimers, no guarantee language, correction workflow, complaint channel | Legal + Product | P17, P21 | OPEN |
| R-07 | Programme scope drifts into unverifiable claims (customers, revenue, success rates) | High | Possible | **High** | Marketing copy review gate; analytics only from real events; no placeholder metrics in production | Product | P16 | OPEN |

## 2. Security risks

| ID | Risk | Impact | Likelihood | Severity | Mitigation | Owner | Milestone | Status |
|---|---|---|---|---|---|---|---|---|
| R-10 | Cross-tenant access to another organisation's application documents | Critical | Possible | **Critical** | Organisation-scoped rows; server-side authorisation on every read; signed URLs bound to the requesting tenant; automated isolation tests per endpoint | Eng | P11 | OPEN |
| R-11 | Malicious file upload (malware, macro document, polyglot, zip bomb) | High | Likely | **High** | Allow-list MIME + extension; size and page limits; AV scan before availability; image re-encode; never execute or inline-render uploads; quarantine bucket | Eng | P11 | OPEN |
| R-12 | Committed provider secret keys | High | Possible | **High** | Secret scanning + push protection; `.gitignore` from day one; env-only keys; rotation runbook; pre-commit hook | Eng | P02 | OPEN |
| R-13 | Payment webhook forgery or replay leads to fraudulent entitlements | High | Possible | **High** | Signature verification; timestamp tolerance; idempotency keys; server-side amount and plan checks; reconciliation job | Eng | P14 | OPEN |
| R-14 | Accidental live charge during development or audit | Critical | Unlikely | **High** | Test keys only until P21; mode guard refusing live keys without `BILLING_LIVE_ENABLED` plus recorded approval; no charge calls in automated agent steps | Eng + Owner | P14, P21 | OPEN |
| R-15 | Account takeover via weak auth or credential stuffing | High | Likely | **High** | Rate-limited auth; breached-password checks; MFA for admins; session rotation; device and session list | Eng | P05, P17 | OPEN |
| R-16 | Privilege escalation from user to admin role | Critical | Possible | **Critical** | Server-side role checks; no client-side trust; admin actions behind step-up auth; audit every role change | Eng | P05, P15 | OPEN |
| R-17 | Missing audit trail makes a dispute or breach investigation impossible | High | Likely | **High** | Append-only audit log written in the same transaction as the state change | Eng | P04 | OPEN |
| R-18 | Repository is public and may later hold sensitive logic or infrastructure hints | Medium | Possible | Medium | Confirm visibility decision before code lands; keep secrets out of the repository regardless | Owner | P02 | OPEN |

## 3. Data protection and compliance risks

| ID | Risk | Impact | Likelihood | Severity | Mitigation | Owner | Milestone | Status |
|---|---|---|---|---|---|---|---|---|
| R-20 | Processing applicant personal and business documents without a lawful basis or DPIA | Critical | Likely | **Critical** | Record lawful basis per purpose; DPIA before document processing at scale; privacy notice; consent capture where relied upon | Owner + Legal | P17 | OPEN |
| R-21 | Failure to register as a data controller of major importance with the NDPC | High | Possible | **High** | Registration decision and filing tracked as a launch gate | Owner | P17, P21 | OPEN |
| R-22 | No retention or deletion policy, so documents are held indefinitely | High | Likely | **High** | Retention schedule per document class; automated purge job; verified deletion path; export on request | Eng + Legal | P17 | OPEN |
| R-23 | Cross-border transfer (Nigeria to UK) without safeguards | High | Possible | **High** | Data-residency decision; transfer mechanism documentation; processor DPAs | Owner + Legal | P20 | OPEN |
| R-24 | UK expansion without ICO fee registration and UK GDPR alignment | Medium | Likely | Medium | Add ICO registration and UK-specific notice to the P20 gate | Owner | P20 | OPEN |
| R-25 | Analytics or marketing cookies set without valid consent | High | Likely | **High** | Consent gate before any non-essential script; documented tag inventory | Eng | P16 | OPEN |

## 4. Delivery and operational risks

| ID | Risk | Impact | Likelihood | Severity | Mitigation | Owner | Milestone | Status |
|---|---|---|---|---|---|---|---|---|
| R-30 | Building on an unapproved architecture forces rework | High | Likely | **High** | ADR-001 sign-off before P02; record the decision | Owner | P02 | OPEN |
| R-31 | The "Freebuff programme" cannot be located, so it may be dropped or contradicted | Medium | Likely | Medium | Request the specification; hold P02 scope open for it | Owner | P02 | BLOCKED |
| R-32 | Premature frontend consolidation breaks earlier functional UI work | Medium | Possible | Medium | Frontend completion and responsive/a11y verification fixed at P19; earlier milestones make functional UI changes only | Eng | All | MONITORING |
| R-33 | No staging environment means features are "verified" only on a laptop | High | Likely | **High** | Preview deployment per PR from P02; staging before P06 | Eng | P02 | OPEN |
| R-34 | Data loss because there is no backup or restore drill | Critical | Possible | **Critical** | Automated backups from first real data; quarterly restore drill; documented RPO/RTO | Eng | P17 | OPEN |
| R-35 | Background jobs fail silently, so reminders and expiry stop working | High | Likely | **High** | Job monitoring; dead-letter queue; alert on missed runs; idempotent jobs | Eng | P18 | OPEN |
| R-36 | Provider lock-in (payment, auth, storage) raises switching cost | Medium | Possible | Medium | Thin adapter layer per provider; canonical internal models | Eng | P14 | MONITORING |
| R-37 | Cost overrun from crawling and AI-assisted discovery at scale | Medium | Likely | Medium | Budget caps; crawl rate limits; AI advisory-only and sampled; cost dashboards | Eng | P07 | OPEN |
| R-38 | Solo-maintainer bus factor | High | Likely | **High** | Documentation; ADRs; runbooks; automated tests; least-privilege access records | Owner | Continuous | OPEN |

## 5. Monetisation risks

| ID | Risk | Impact | Likelihood | Severity | Mitigation | Owner | Milestone | Status |
|---|---|---|---|---|---|---|---|---|
| R-40 | Prices are treated as final before market validation | Medium | Likely | Medium | Prices as configuration; no public pricing until validated; A/B via feature flags | Product | P13 | OPEN |
| R-41 | Charging in the wrong currency or without tax handling | High | Possible | **High** | Currency per market; tax treatment reviewed before live billing; no live charges until P21 | Owner + Finance | P13, P21 | OPEN |
| R-42 | Entitlement bypass (free user reaches paid features via direct URL or API) | High | Possible | **High** | Authorise entitlements server-side on every request; test each gated route with a free account | Eng | P13, P17 | OPEN |
| R-43 | Refund and dispute handling undefined at launch | Medium | Likely | Medium | Written refund policy and manual process before live billing | Owner | P21 | OPEN |

## 6. Risks specific to this audit's baseline

| ID | Risk | Impact | Likelihood | Severity | Mitigation | Owner | Milestone | Status |
|---|---|---|---|---|---|---|---|---|
| R-50 | Stakeholders believe existing CARAVAN functionality is being preserved when none exists | High | Likely | **High** | This audit states the baseline plainly; circulate the final report before P02 | Owner | Now | OPEN |
| R-51 | Prior CARAVAN work exists outside this repository and is lost or duplicated | High | Possible | **High** | Confirm whether an earlier codebase exists; if so, import it and re-audit before P02 | Owner | P02 | BLOCKED |
| R-52 | The empty repository is mistaken for a successful build because CI is green | High | Possible | **High** | Status vocabulary enforced: no capability VERIFIED without an exercised end-to-end run | Eng | Continuous | MONITORING |

---

## Escalation rule

Any risk that becomes **Critical** and **OPEN** blocks the next milestone gate until it is MITIGATING with an owner and a date. R-01, R-10, R-16, R-20 and R-34 currently qualify and must be designed for, not merely noted, in P04–P17.
