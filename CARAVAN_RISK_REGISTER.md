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
| R-01 | An unverified or fabricated opportunity is published, destroying user trust and potentially causing financial harm to applicants | Critical | Possible | **Critical** | P08 closes the code path: publication needs the `review_opportunity.publish` grant, a seven-item checklist of accepted claims, a successful source check within 60 days, no open conflict or material change, and a written reason; `SystemContext` is refused for `verified`/`published`; history is append-only. Residual risk is reviewer judgement, tracked as R-116 | Product + Eng | P06, P08 | MITIGATED (partial) |
| R-02 | Expired opportunities remain live and users apply to closed programmes | High | Likely | **High** | Time-driven expiry job; hard public filter on closing date; reminder before closure; visible status badge | Eng | P08, P18 | OPEN |
| R-03 | Source drift: the funder changes terms after verification and CARAVAN shows stale facts | High | Almost certain | **High** | P08 classifies drift: a material change suspends a published record, marks affected claims `requires_recheck` and opens a task; freshness blocks publication after 60 days. Still missing: an automated schedule (R-126) | Eng | P08, P18 | MITIGATING |
| R-04 | Duplicate opportunities from multiple sources confuse users and distort search | Medium | Likely | Medium | P07 flags matches; P08 adds a queue screen and a resolution that archives the duplicate with `merged_into_opportunity_id` and refuses to publish a merged record (R-119) | Eng | P07, P08 | MITIGATED |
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
| R-15 | Account takeover via weak auth or credential stuffing | High | Likely | **High** | Partly mitigated: Argon2id, per-route rate limits, 5-attempt lockout, server-side revocable sessions, identical responses for unknown users. Still open: breached-password lists, MFA for admins, session list UI, shared rate-limit store | Eng | P05, P17 | MITIGATING |
| R-16 | Privilege escalation from user to admin role | Critical | Possible | **Critical** | Organisation-level escalation is blocked by the role matrix and tested (member cannot grant at or above their own; last owner protected; every change audited). Admin roles do not exist yet, so the admin surface still needs step-up auth when P15 builds it | Eng | P15, P17 | MITIGATING |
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
| R-30 | Building on an unapproved architecture forces rework | High | Likely | **High** | ADR-001 sign-off before P02; record the decision. ADR-0001 recorded as accepted for the foundation build; hosting, database provider and licence still undecided | Owner | P02 | MITIGATING |
| R-31 | The "Freebuff programme" cannot be located, so it may be dropped or contradicted | Medium | Likely | Medium | Request the specification; hold P02 scope open for it | Owner | P02 | BLOCKED |
| R-32 | Premature frontend consolidation breaks earlier functional UI work | Medium | Possible | Medium | Frontend completion and responsive/a11y verification fixed at P19; earlier milestones make functional UI changes only | Eng | All | MONITORING |
| R-33 | No staging environment means features are "verified" only on a laptop | High | Likely | **High** | Preview deployment per PR from P02; staging before P06. P02 added browser tests in CI but **no deployment**, so the risk is unchanged | Eng | P02 | OPEN |
| R-34 | Data loss because there is no backup or restore drill | Critical | Possible | **Critical** | Automated backups from first real data; quarterly restore drill; documented RPO/RTO | Eng | P17 | OPEN |
| R-35 | Background jobs fail silently, so reminders and expiry stop working | High | Likely | **High** | Job monitoring; dead-letter queue; alert on missed runs; idempotent jobs | Eng | P18 | OPEN |
| R-36 | Provider lock-in (payment, auth, storage) raises switching cost | Medium | Possible | Medium | Thin adapter layer per provider; canonical internal models | Eng | P14 | MONITORING |
| R-37 | Cost overrun from crawling and AI-assisted discovery at scale | Medium | Likely | Medium | Budget caps; crawl rate limits; AI advisory-only and sampled; cost dashboards | Eng | P07 | OPEN |
| R-38 | Accounts stranded because no transactional email provider is connected, so registration cannot complete in a deployment | High | Almost certain | **High** | Registration is refused with `503` rather than accepting an unverifiable account; readiness reports authentication as not ready; provider selection is a launch gate | Owner + Eng | P17, P21 | OPEN |
| R-39 | Rate limiting is process-local, so a multi-instance deployment can be brute-forced past it | Medium | Likely | Medium | Account lockout still applies per account; shared limiter store required before scaling out | Eng | P17 | OPEN |
| R-90 | Private data read through a repository function that never checked the caller | High | Likely | **High** | Partly mitigated: every private read and write now requires an `AccessContext` and refuses foreign rows, proven by 24 PostgreSQL isolation tests. Residual: no database-level row security, and two reference-data writes still take no context | Eng | P17 | MITIGATING |
| R-40 | Auth.js `UntrustedHost` misconfiguration blocks every sign-in after deployment | Medium | Possible | Medium | `AUTH_URL` or `AUTH_TRUST_HOST` documented in `.env.example` and `docs/AUTHENTICATION.md`; readiness marks authentication not ready when the configuration is invalid | Eng | P21 | MITIGATING |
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

Any risk that becomes **Critical** and **OPEN** blocks the next milestone gate until it is MITIGATING with an owner and a date. R-01, R-10, R-20 and R-34 currently qualify and must be designed for, not merely noted, in P06–P17.

---

## 7. Foundation build updates (P02, 2026-12-03)

New risks introduced or sharpened by the foundation build. Evidence: `CARAVAN_VERIFICATION_LEDGER.md` §G.

| ID | Risk | Impact | Likelihood | Severity | Mitigation | Owner | Milestone | Status |
|---|---|---|---|---|---|---|---|---|
| R-60 | PostgreSQL error codes are hidden by Drizzle's error wrapping, so constraint violations surface as generic 500s | Medium | Almost certain without handling | Medium | `postgresErrorCode()` walks the `cause` chain; mapping covered by unit and database tests | Eng | P02 | MITIGATED |
| R-61 | CI workflows are committed but never executed, creating false confidence | High | Likely | **High** | Observe the first GitHub Actions run before raising F-03 above IMPLEMENTED; treat local-only runs as TESTED, not VERIFIED | Eng | P02 | OPEN |
| R-62 | Next.js 16 renamed conventions (`middleware` → `proxy`) and moved TypeScript defaults, so upgrades can silently change behaviour | Medium | Possible | Medium | Pin versions; read release notes on upgrade; E2E asserts headers and routes; Dependabot groups minor updates for review | Eng | Continuous | MONITORING |
| R-63 | `style-src 'unsafe-inline'` weakens CSP, allowing style-based attacks if an injection point appears | Medium | Possible | Medium | No user-generated HTML exists; remove inline styles and tighten CSP in P17 | Eng | P17 | OPEN |
| R-64 | The rate limiter exists but is not wired to any route, so it provides no protection and may be mistaken for a control | Medium | Possible | Medium | Wire to auth, search and mutating endpoints in P17; add an E2E assertion that limits trigger | Eng | P17 | OPEN |
| R-65 | The fail-closed auth boundary could be read as "authentication is implemented" | Medium | Possible | Medium | Capability register marks auth NOT_IMPLEMENTED; readiness says the identity stage is pending; SECURITY.md states no auth exists | Product + Eng | P05 | MONITORING |
| R-66 | Local verification against a single-machine PostgreSQL hides provider-specific behaviour (pooling limits, TLS, extensions) | High | Possible | **High** | Staging on the chosen managed provider before P06; run migrations there first | Eng | P21 | OPEN |

Escalation rule unchanged: a **Critical** and **OPEN** risk blocks the next milestone gate. R-61
must close before P03 is treated as complete.


## 8. Public platform updates (P03, 2026-12-03)

Evidence: `CARAVAN_VERIFICATION_LEDGER.md` §H. P03 remains a local deliverable: nothing is deployed,
so R-61 (unexecuted CI) still blocks treating any stage as complete.

| ID | Risk | Impact | Likelihood | Severity | Mitigation | Owner | Milestone | Status |
|---|---|---|---|---|---|---|---|---|
| R-70 | Static prerendering shipped HTML without the CSP nonce, so `strict-dynamic` blocked all scripts and client components never hydrated in production | High | Almost certain | **High** | Fixed: pages render dynamically so Next attaches the per-request nonce; browser tests exercise hydration (mobile menu, form validation). Revisit at P19 when choosing hashes for static pages or accepting dynamic rendering | Eng | P03, P19 | CLOSED (fix verified locally) |
| R-71 | A contact form that cannot deliver may leave users believing their message was sent | Medium | Likely | Medium | Route returns `503 NOT_CONFIGURED` with "Nothing was sent or stored"; the page warns before submission and the success path is unreachable; browser test asserts no success language | Product + Eng | P03, P18 | MITIGATED |
| R-72 | Every page is now dynamically rendered, so HTML is not cached at the edge and origin load scales with traffic | Medium | Likely | Medium | Acceptable while traffic is low; add caching or a static/hash-based CSP at P19; rate limiting and CDN in P17 | Eng | P17, P19 | OPEN |
| R-73 | Preliminary legal drafts could be mistaken for reviewed compliance documents | High | Possible | **High** | Pages are labelled "Preliminary draft — requires legal review" with a draft date; privacy notice lists no invented entity, DPO or address; legal review remains a launch gate | Owner + Legal | P17, P21 | MITIGATED |
| R-74 | The contact rate limiter is per-process and resets on restart, so it cannot stop distributed or post-restart abuse | Medium | Possible | Medium | Replace with a shared store (database or Redis) when delivery is wired in P18; keep the honeypot and body-size limit | Eng | P18 | OPEN |
| R-75 | Public copy drifts towards unverifiable claims as pages are added | High | Possible | **High** | Copy lives in `src/content/`; `content-integrity` tests reject testimonials, social proof, prices and funding amounts; review gate stays in force | Product | Continuous | MONITORING |

## 9. Core data model updates (P04, 2026-12-03)

Evidence: `CARAVAN_VERIFICATION_LEDGER.md` §I. The schema is verified locally; nothing is deployed
and nothing is authenticated, so every risk that depends on a request boundary remains open.

| ID | Risk | Impact | Likelihood | Severity | Mitigation | Owner | Milestone | Status |
|---|---|---|---|---|---|---|---|---|
| R-80 | Repository functions enforce ownership only by convention: with no authentication, any future route could read another account's documents or applications | Critical | Possible | **Critical** | Owner-scoped queries exist and are tested; P05 must add a session-derived actor and every read path must take it. Add cross-account tests before any multi-tenant route ships | Eng | P05, P17 | OPEN |
| R-81 | Row-level security is not enabled, so a compromised query layer or an admin script can read every tenant's data | High | Possible | **High** | Decide at P17 whether to enable RLS with a session variable; until then keep the database role least-privileged and never expose it to the browser | Eng | P17 | OPEN |
| R-82 | Append-only triggers block `UPDATE`/`DELETE` on audit and history tables, so a user deletion request cannot cascade through them | Medium | Likely | Medium | User deletion is anonymisation (tombstone row) rather than row deletion; audit actor FKs are `NO ACTION`. The privacy flow must be documented before launch | Eng + Legal | P17 | MITIGATED |
| R-83 | `storage_key` is nullable and unconstrained, so a future upload feature could write a path before any scanning or validation exists | High | Possible | **High** | `documents.upload_status` starts at `pending`; `uploaded` requires provider, key and size; the metadata projection excludes storage columns. P11 must add MIME allow-listing, size limits, checksum verification and malware scanning | Eng | P11 | MITIGATED (partial) |
| R-84 | The seed script can write to whatever `DATABASE_URL` points at, and an operator could run it against production | Medium | Possible | Medium | Refuses to run when `NODE_ENV=production` unless `ALLOW_PROD_SEED=true`; writes reference rows only; idempotent | Eng | P04 | MITIGATED |
| R-85 | Money is stored in minor units, but no formatting, rounding or currency-conversion rules exist yet, so a UI could display 500000 as ₦500,000.00 or ₦5,000.00 depending on interpretation | Medium | Likely | Medium | Amounts are integers with a currency code and a documented minor-unit convention; P09 must centralise formatting and add tests per currency before any amount is rendered | Eng | P09 | OPEN |
| R-86 | Reference vocabulary is seeded from hand-written lists; an error in a region name or code would propagate into eligibility matching | Medium | Possible | Medium | Data is limited to ISO-coded subdivisions and reviewed vocabularies; tests assert counts and the presence of `NG-FC`; any future import needs a review step | Product | P04, P07 | MITIGATED |
| R-87 | The opportunity lifecycle is enforced in the repository and the database, but no authorisation layer decides who may review, verify or publish | High | Certain | **High** | Database requires a human actor for VERIFIED/PUBLISHED; repository records the actor. P06 must add role checks, and P05 must supply verified identities | Eng | P05, P06 | OPEN |
| R-88 | Local PostgreSQL is the only environment; the migration has never run against a managed provider with different extensions, roles or connection limits | High | Possible | **High** | `gen_random_uuid()` requires PostgreSQL 13+ (local 17.12). Verify the provider's version, role permissions and `plpgsql` availability before the first deployment | Eng + Owner | P20 | OPEN |
| R-89 | Hand-maintained triggers in `0001_core_domain.sql` can drift from the Drizzle schema, because `drizzle-kit` does not model them | Medium | Likely | Medium | Trigger behaviour is covered by database tests; any migration that recreates these tables must copy the trigger block (documented in `docs/DATA_MODEL.md`) | Eng | Continuous | MONITORING |

## 10. Security and regression audit updates (P06-1, 2026-12-03)

Evidence: `CARAVAN_VERIFICATION_LEDGER.md` §M. Five defects were fixed with probes in
`tests/db/security-audit.test.ts`. R-87 is now partly closed: the reviewer must be a real, active,
verified account, but the *right* to review is still decided by internal code, because no admin role
exists until P15.

| ID | Risk | Impact | Likelihood | Severity | Mitigation | Owner | Milestone | Status |
|---|---|---|---|---|---|---|---|---|
| R-90 | A system context is a plain object, so any future route that forwards a request body as a context could hand out `admin_console` powers | Critical | Possible | **Critical** | `SystemContext` carries a `Symbol.for("caravan.system-context")` brand that JSON cannot represent; `isSystemContext` requires it; a JSON round-trip probe fails closed with `NOT_FOUND` | Eng | P06-1 | CLOSED (fix verified locally) |
| R-91 | Verification could be attributed to a reviewer who does not exist, is suspended, or never confirmed their email, making the audit trail fiction | High | Likely | **High** | `requireEligibleReviewer` runs inside the accepting transaction: unknown or deleted or suspended → `NOT_FOUND`, unverified email → `BAD_REQUEST` | Eng | P06-1 | CLOSED (fix verified locally) |
| R-92 | Evidence rows (reviewer id, review note, source status) were readable by any signed-in user once an opportunity was published, exposing who reviewed what and any internal commentary | High | Likely | **High** | Evidence reads require an internal context at every status; the public page uses the narrow `PublishedOpportunitySource` projection | Eng | P06-1 | CLOSED (fix verified locally) |
| R-93 | New listings could be attributed to an archived funder, so a retired provider would keep appearing as active | Medium | Possible | Medium | `createOpportunity` refuses an archived provider with `CONFLICT`; reactivation clears `archived_at`; repeat archive keeps the first timestamp | Eng | P06-1 | CLOSED (fix verified locally) |
| R-94 | `last_checked_at` is stored but nothing re-checks a source, so a published record can display a check date months old while still reading as verified | High | Certain | **High** | P08 adds `recordSourceCheck` (a failed check never moves `last_checked_at`), a freshness classification, publication refusal after 60 days, and a sweep that opens recheck tasks. The sweep still has no scheduler (R-126) | Eng | P08 | MITIGATING |
| R-95 | The brief's lifecycle includes `WITHDRAWN`, which the schema does not model; a funder cancelling a grant can only be handled as `expired` or `archived` | Medium | Likely | Medium | `withdrawn` and `suspended` are now states with their own transitions; withdrawal hides the record from the public catalogue and keeps `published_at` | Eng + Product | P08 | CLOSED (fix verified locally) |
| R-96 | No admin role or `admin_console` grant exists, so the registry has no authorised operator path; the first admin route added without RBAC would be a privilege hole | High | Certain | **High** | The registry is reachable only from server code, and every write demands an internal context. P15 must add roles, grants and audited admin actions before any admin route ships | Eng | P15 | OPEN |
| R-97 | `/status` publishes readiness detail — which variable is missing and which providers are configured — to anonymous callers | Low | Certain | Low | No secret values are exposed, only names and states. Decide at P17 whether details move behind authentication and leave a coarse public health signal | Eng + Product | P17 | MONITORING |
| R-98 | The public catalogue returns an empty result set when the database read fails, so uptime monitoring that watches content rather than the log event could read an outage as "no opportunities" | Medium | Possible | Medium | The page renders an explicit "catalogue is temporarily unavailable" callout; alert on the `Opportunity catalogue query failed` log event, and add a synthetic check in P18 | Eng | P18 | MITIGATED (partial) |
| R-99 | A local database with unapplied migrations serves a broken catalogue that only fails when a page is rendered | Medium | Likely | Medium | `npm run db:migrate` is a prerequisite of `test:e2e` and of any local run; readiness reports the migration state. Observed live during P06-1 (33 of 37 tables) and resolved by migrating | Eng | Continuous | MITIGATED |
| R-100 | Audit events are written after the domain transaction commits, so a crash between the two leaves a change without an audit row | Low | Possible | Low | The changed rows carry their own actor (`reviewer_user_id`, `opportunity_status_history.actor_user_id`), so the trail can be reconstructed; P17 moves `recordAuditEvent` into the same transaction at all nine call sites | Eng | P17 | MITIGATED (partial) |

## 11. Discovery and ingestion updates (P07, 2026-12-03)

Evidence: `CARAVAN_VERIFICATION_LEDGER.md` §N. R-04 (duplicate opportunities) is now partly closed:
duplicates are detected deterministically and queued, never merged. R-03 (source drift) is detected
but not acted on, so it stays OPEN until P08.

| ID | Risk | Impact | Likelihood | Severity | Mitigation | Owner | Milestone | Status |
|---|---|---|---|---|---|---|---|---|
| R-101 | Server-side request forgery through a registered source or a redirect to an internal address, exposing cloud metadata or internal services | Critical | Possible | **Critical** | HTTPS only; per-hop validation (scheme, port, allow-list, literal address, DNS) with the resolved address pinned; loopback/private/link-local/CGNAT/multicast/metadata blocked; redirects capped and re-validated. Probes in `tests/unit/discovery-retrieval.test.ts` | Eng | P07 | CLOSED (fix verified locally) |
| R-102 | An automated run publishes, verifies or rewrites an opportunity, turning a heuristic into a public claim | Critical | Unlikely | **Critical** | `systemContext("discovery")` is limited to unverified providers, drafts, pending sources and pending claims; 8 denial probes in `tests/db/discovery-security.test.ts`; the publication trigger still needs a human actor and accepted evidence | Eng | P07 | CLOSED (fix verified locally) |
| R-103 | Prompt injection in a funder page drives the pipeline to mark a record verified or to fetch an internal URL | High | Possible | **High** | No instruction channel: extraction is rule-based, page text is data, `suspiciousInstruction` is recorded, and the pipeline has no capability to publish; script/style content is discarded | Eng | P07 | CLOSED (fix verified locally) |
| R-104 | A fabricated or ambiguous amount or deadline is shown as fact because the extractor guessed | High | Possible | **High** | Only `found` values reach a draft; mixed currency and slash dates are `ambiguous`; a bare number without a currency is ignored; the draft still needs a reviewer | Product + Eng | P07 | MITIGATING |
| R-105 | A wrong or stale draft is created because the same programme is already published under a different URL | Medium | Likely | Medium | Canonical URL, provider+title, application URL and title similarity are checked; matches queue for review and nothing is merged; `related` never suppresses a new programme | Eng | P07 | MITIGATED (partial) |
| R-106 | Discovery reads a source whose terms forbid automated retrieval, creating a legal or reputational problem | High | Possible | **High** | Registration is a human, documented decision (`docs/DISCOVERY_SOURCE_POLICY.md`); `robots.txt` is respected; the user agent identifies the crawler; a publisher request is honoured by pausing the source | Product + Legal | P07 | MITIGATING |
| R-107 | An unbounded fetch or a huge page exhausts memory or a worker, taking the service down | High | Possible | **High** | Body cap (default 2 MiB, clamped), per-request timeout, redirect and retry caps, stream destroyed past the cap; the scheduler runs one source at a time | Eng | P07 | CLOSED (fix verified locally) |
| R-108 | Two schedulers run the same source twice and double-create drafts | Medium | Possible | Medium | The run claim locks the source row in a transaction; a partial unique index allows one live run; the second scheduler gets `CONFLICT` and skips | Eng | P07 | CLOSED (fix verified locally) |
| R-109 | A crashed worker leaves a `running` run that blocks its source for ever | Medium | Possible | Medium | `reapStaleRuns` marks runs older than 120 minutes failed; probe in "run coordination" | Eng | P07 | CLOSED (fix verified locally) |
| R-110 | A curated import becomes a back door that bypasses provenance, because a row can claim any amount or deadline | Medium | Possible | Medium | Every row must name the official URL; the import writes a candidate with `curated_import`, a pending source and pending claims; the reviewer still accepts each claim | Product + Eng | P07 | MITIGATING |
| R-111 | Discovery is enabled in a live environment before source policy and review capacity exist, flooding the queue or contacting sources without permission | High | Possible | **High** | Two independent switches (`DISCOVERY_ENABLED`, `DISCOVERY_ALLOW_NETWORK`), both off by default; the CLI refuses with a stated reason; the source policy is a written gate | Product + Eng | P07 | MITIGATING |
| R-112 | Source drift is detected but a published opportunity keeps showing the old deadline | High | Likely | **High** | `sweepMaterialChanges` suspends a published record whose material fields changed, marks the affected claims `requires_recheck` and opens a task; verified by a db test. It is idempotent and refuses to act on presentational changes | Eng | P08 | CLOSED (fix verified locally) |
| R-113 | Duplicate matching degrades as the catalogue grows, because each run compares against at most 1,000 opportunities | Low | Likely | Low | Bounded for now; P09 adds a blocking key (provider, normalised title prefix, closing month) before the catalogue grows | Eng | P09 | MONITORING |
| R-114 | A funder page renders its programme only in JavaScript, so discovery silently misses it | Medium | Likely | Medium | The limitation is documented and recorded per run; no headless browser is used. Reviewers can still add such programmes through the curated import | Product + Eng | P07 | ACCEPTED |

## 5. P08 review-workflow risks

| ID | Risk | Impact | Likelihood | Severity | Mitigation | Owner | Milestone | Status |
|---|---|---|---|---|---|---|---|---|
| R-115 | Reviewer authority creeps until everyone can publish, recreating the single-approver problem the workflow exists to prevent | High | Likely | **High** | Authority is per-permission, not a role; `review_opportunity.publish` is withheld from the default grant; every change is a CLI action that writes `reviewer_events` and `audit_events`; `/review` shows only the forms the actor may use | Eng + Product | P08 | MITIGATING |
| R-116 | A reviewer publishes a fabricated or wrong record, and the audit trail names them but does not stop them | Critical | Possible | **Critical** | Evidence must quote source text (a bare link is refused), conflicts must be resolved before verification, the checklist cannot waive identity, funding, eligibility or dates, publication is a second permission, and every decision is attributable and append-only. A second-person rule for publication is a product decision, not implemented | Product | P08, P21 | OPEN |
| R-117 | A reviewer leaves the organisation but keeps an active grant, because nothing links HR offboarding to CARAVAN | High | Possible | **High** | `suspend` and `revoke` take effect on the next request and close all active permissions; provisioning is CLI-only. There is no automated offboarding feed or periodic access review yet | Eng + Ops | P08, P17 | MITIGATING |
| R-118 | An ordinary signed-in user reaches `/review` or a record screen by URL and reads internal evidence | High | Possible | **High** | Every page calls `getReviewerAccess`; every service calls `requireReviewer` with a specific permission; a missing grant returns `FORBIDDEN`. Browser tests cover the signed-out gate; the signed-in non-reviewer path is covered by db tests | Eng | P08 | CLOSED (fix verified locally) |
| R-119 | Confirming a duplicate archives the only copy of a record, losing the opportunity | High | Possible | **High** | `confirmed_duplicate` requires an explicit canonical record; the duplicate is archived with `merged_into_opportunity_id`, never deleted; a merged record cannot be published; the resolution is unique per match | Eng | P08 | CLOSED (fix verified locally) |
| R-120 | A reviewer waives checklist items to push a record through | High | Possible | **High** | Funder identity, programme identity and availability refuse `not_applicable`; every waiver needs a note of at least ten characters; the checklist is stored with the verification. Funding, eligibility, dates and application are waivable by design, so a record can be verified without a stated amount — an open product decision recorded in `docs/engineering/IMPLEMENTATION_STATUS.md` §5 | Eng + Product | P08 | MITIGATING |
| R-121 | A claim conflict is resolved in favour of the wrong source, and the wrong value becomes public | Medium | Possible | Medium | Resolution requires a code and a note, is attributable, and is stored on the conflict; the reviewer can see both claims side by side. Reviewer judgement cannot be automated away | Product | P08 | ACCEPTED |
| R-122 | A sweep demotes many published records at once because classification is too broad | Medium | Possible | Medium | Only material fields demote; unknown fields default to material on purpose; presentational fields are recorded and ignored; every assessment is stored and auditable; a demoted record returns through normal verification | Eng | P08 | MITIGATING |
| R-123 | A forged POST to a server action performs a review decision the attacker is not allowed to make | High | Unlikely | **High** | Next.js server actions reject cross-origin requests; each action resolves the actor from the session and delegates to a service that checks the grant and permission; no action trusts a user id from the form | Eng | P08 | MITIGATING |
| R-124 | The queue exposes candidate URLs, titles and provider names to a reviewer who only needs one category | Low | Possible | Low | Queue access requires `review_queue.read`; the queue shows only title, provider, country, source name and counts, not claim text or applicant data | Eng | P08 | ACCEPTED |
| R-125 | Two reviewers verify the same record concurrently and the second overwrites the first | Medium | Possible | Medium | `verify` and `publish` accept `expectedUpdatedAt`; a changed record raises `CONFLICT` and asks for a reload; task closure uses an optimistic `version` | Eng | P08 | CLOSED (fix verified locally) |
| R-126 | The material-change and freshness sweeps never run, because there is no scheduler in the deployment | High | Certain | **High** | Both sweeps are deterministic CLI commands with tests; they must be wired to a platform cron in P18. Until then, the queue and the publication freshness rule limit the damage, but stale records can stay published | Eng | P18 | OPEN |
| R-127 | The review screen is used on a small screen or with a keyboard, and a destructive decision is hard to reach or easy to misfire | Medium | Likely | Medium | Forms are labelled, grouped in fieldsets, and every destructive action needs a typed reason; the layout is functional only until the P19 responsive and accessibility pass | Eng | P19 | OPEN |
| R-128 | A keyword search returns everything because the query is used for ranking only, and the result count is a lie | High | Certain (found and fixed) | **High** | Found by `tests/db/search.test.ts`; the keyword is now a predicate in the shared filter builder, and the regression test asserts a metacharacter query returns 0 while the table survives (Q-D1) | Eng | P09 | CLOSED (fix verified locally) |
| R-129 | A user searches `100%` and receives the entire catalogue | Medium | Likely | Medium | `%` and `_` are escaped before use in `ILIKE`; tested with a bare `%` query returning 0 (Q-3) | Eng | P09 | CLOSED (fix verified locally) |
| R-130 | A profile is edited after an assessment, and the stored result silently disagrees with the current profile | High | Possible | **High** | Assessments pin `profile_version` and store `inputHash`; the engine re-runs against the requested version, so a new profile produces a new row rather than mutating the old one (Q-15) | Eng | P10 | MITIGATING |
| R-131 | A machine assessment is mistaken for verification of the opportunity | Critical | Possible | **Critical** | The engine only reads `published` opportunities and writes `eligibility_assessments`; it has no path to `verified` or `published`. Product copy must still avoid presenting "eligible" as "approved" — a copy review is owed in P19 | Product | P10, P19 | MITIGATING |
| R-132 | A wrong or over-broad eligibility criterion produces a confidently wrong answer for every user | High | Possible | **High** | Criteria are administrator-authored and versioned by `replaceCriteria`; each result quotes the criterion that produced it, so a wrong rule is visible rather than hidden. There is no second-approver rule for criteria yet | Product + Eng | P10, P15 | OPEN |
| R-133 | A seeded source URL points at a domain that is not the institution's, and the crawler later trusts it | High | Unlikely | **High** | Seeded rows are `paused` with `reliability: unknown` and an `allowedDomains` list containing only their own host; nothing crawls until an operator activates the source; the seed contains no opportunity claims (Q-21 … Q-24) | Eng + Ops | P09, P15 | MITIGATING |
| R-134 | The Nigerian seed is read as "CARAVAN has 10 funding opportunities" | High | Likely | **High** | The seed contains institutions, not opportunities; no opportunity row is created; the module comment and the ledger both state this explicitly | Product | P09 | MITIGATING |
| R-135 | Search performance degrades as the corpus grows, because the keyword predicate adds a trigram comparison per row | Medium | Possible | Medium | The predicate is `OR`-combined with an indexed FTS match, and the GIN index is on `search_vector`; no production-sized corpus has been measured, so a query plan review is owed before launch | Eng | P18 | OPEN |
| R-136 | An assessment or profile read is not audited, so a support dispute cannot be reconstructed | Medium | Possible | Medium | Reads are owner-scoped and unlogged; the audit trail covers writes and review decisions only. Adding read auditing is a P17 decision because it increases personal-data processing | Eng + Product | P17 | OPEN |

## 12. Source governance and real discovery (P11, 2026-12-03)

| ID | Risk | Severity | Likelihood | Rating | Mitigation | Owner | Stage | Status |
|---|---|---|---|---|---|---|---|---|
| R-137 | A source is activated because someone wants more listings, not because the publisher permits automated retrieval | High | Possible | **High** | Activation refuses unless both terms and robots reviews are recorded as `permitted`, and names each blocker; every move is written to an append-only review record with reviewer, reason and evidence URL (R-4, R-5) | Eng + Ops | P11 | CLOSED (fix verified locally) |
| R-138 | A reviewer rewrites history to justify a decision after the fact | Medium | Unlikely | Medium | `discovery_source_reviews` rejects `UPDATE` and `DELETE` at the database, not only in application code (R-9) | Eng | P11 | CLOSED (fix verified locally) |
| R-139 | A site outage is read as evidence that the publisher is untrustworthy, and a legitimate ministry is quietly demoted | High | Likely | **High** | Health and reliability are separate columns; failure counters never write `reliability_grade`, and health recovery never changes lifecycle status (R-10, R-11) | Eng | P11 | CLOSED (fix verified locally) |
| R-140 | The reliability grade is treated as a truth score by product copy or by users | High | Possible | **High** | The heuristic returns reasons and limitations on every call, and `high` is unreachable without a primary source on an official domain, 90%+ retrieval success and few corrections (R-14 … R-18). Copy review is still owed | Product + Eng | P11, P19 | MITIGATING |
| R-141 | A connector is assumed to work because it is listed in the registry | High | Possible | **High** | Descriptors carry an explicit `status`; `planned` connectors are refused by `validateConnectorConfig` and are never reached by the engine (R-21) | Eng | P11 | CLOSED (fix verified locally) |
| R-142 | A scheduled run never happens because the due-source query crashes on a bound `Date` | High | Certain (found and fixed) | **High** | Found by the governance suite; the query binds an ISO string and casts to `timestamptz` (R-D1) | Eng | P11 | CLOSED (fix verified locally) |
| R-143 | Test fixtures leak into a real catalogue and are read as live funding | Critical | Possible | **Critical** | Fixtures are titled `E2E Fixture …`, providers are named as fixtures, the seeder refuses `NODE_ENV=production` and refuses to run without `E2E_FIXTURES_ALLOWED=1`, so it must be aimed at a scratch database on purpose | Eng + Ops | P11 | MITIGATING |
| R-144 | Governance endpoints expose internal review state to any signed-in user | High | Possible | **High** | Every service call starts with `requireReviewer` and a specific permission (`source.read`, `discovery.run`, `review_candidate.inspect`, `review_duplicate.resolve`); the route layer refuses anonymous callers before touching the database (R-25) | Eng | P11 | MITIGATING |
| R-145 | No scheduler runs, so even a correctly governed source is never polled | High | Certain | **High** | `listDueSources`, `reapStaleRuns` and the run pipeline are deterministic and tested; they must be wired to a platform cron in P18. Until then nothing is discovered automatically | Eng | P18 | OPEN |
| R-146 | A single manual run is used to claim "discovery works" without a real source | High | Likely | **High** | The ledger and audit state plainly that no live crawl has occurred; no source is active, so no run can start against a real institution | Product | P11, P12 | MITIGATING |
| R-147 | Retrieval silently fails against every real publisher, so "discovery works" is asserted from unit tests with injected fetchers | High | Certain (found and fixed) | **High** | Found the moment a real source was activated: the pinned DNS `lookup` answered only the single-address shape, which Node's dual-stack request rejects (`ERR_INVALID_IP_ADDRESS`). Both shapes are answered and a live run now returns HTTP 200 (P12-D1, P12-06) | Eng | P12 | CLOSED (fix verified locally) |
| R-148 | A programme with several funding tiers is published with one invented figure | High | Possible | **High** | The extractor marks tiered amounts ambiguous and writes nothing; the draft carries no amount and a reviewer must supply or record the structure (P12-08, P12-L1) | Product + Eng | P12 | MITIGATING |
| R-149 | Automated retrieval is mistaken for human confirmation of a record | Medium | Possible | Medium | `last_source_checked_at` moves only when a reviewer records a source check or accepts a source; the page now states that plainly instead of `Never (— ago)` (P12-L3, P12-D4) | Eng | P12 | CLOSED (fix verified locally) |
| R-150 | A reviewer is shown site navigation as "evidence" and accepts a claim without reading the page | Medium | Likely | Medium | Claim text is the retrieved document text with its `sha256` and URL; the reviewer can open the source. Sentence-level claim windows are owed (P12-L2) | Eng | P12, P13 | OPEN |
| R-151 | Test fixtures and the empty-catalogue test disagree, so the browser suite is red whenever fixtures are seeded | Medium | Certain (found and fixed) | Medium | The test now asserts that a non-empty catalogue lists only labelled fixtures (P12-D5) | Eng | P12 | CLOSED (fix verified locally) |
| R-152 | One successful retrieval is read as coverage of the Nigerian funding landscape | High | Likely | **High** | One source, one run, one draft. Nine sources remain `paused` and unreviewed; the ledger and capability register say so (P12-02, P12-L5) | Product | P12 | MITIGATING |

## 13. Applications, lifecycle and funding management (programme prompt 07, 2026-12-04)

| ID | Risk | Severity | Likelihood | Rating | Mitigation | Owner | Stage | Status |
|---|---|---|---|---|---|---|---|---|
| R-153 | The platform is read as having submitted an application to a funder, creating a false expectation of a decision | Critical | Likely | **Critical** | Submission is a separate, explicit act: the route requires `confirmed: true`, stores who said it and when, and the workspace states that CARAVAN cannot see the funder's portal (T-06, T-21). A transition to `submitted` is refused | Product + Eng | Prompt 07 | MITIGATING |
| R-154 | One applicant reads another applicant's preparation, budget or award | Critical | Possible | **Critical** | Every service path starts with `requireApplication`, which resolves the owner and reports a foreign id as `NOT_FOUND`; organisation access is re-derived from membership on each call; cross-account tests cover workspace, reference write and award reads (T-05, T-17) | Eng | Prompt 07 | MITIGATING |
| R-155 | An applicant moves their own record into a reviewer state and manufactures a decision | High | Possible | **High** | Applicant and reviewer transition tables are disjoint; the applicant path cannot reach `acknowledged`, `under_review`, `offer_received`, `awarded` or `rejected` (T-07, T-19) | Eng | Prompt 07 | MITIGATING |
| R-156 | A recorded award is read as money received | High | Likely | **High** | An award starts `unverified`, only a reviewer marks it `reviewed`, and planned, confirmed and received disbursements are separate sums; no payment provider is called (T-15, T-16) | Product + Eng | Prompt 07 | MITIGATING |
| R-157 | A disbursement is confirmed without evidence and the funding record drifts from reality | High | Possible | **High** | Advancing an instalment past `planned` requires an evidence note, and the total cannot exceed the award (T-16) | Eng | Prompt 07 | MITIGATING |
| R-158 | Internal reviewer notes are shown to the applicant | High | Possible | **High** | `visibility = internal` notes can only be written by a reviewer and are excluded from the applicant's list; tested in both directions (T-11) | Eng | Prompt 07 | MITIGATING |
| R-159 | A funder deadline is invented by the applicant and later quoted as fact | Medium | Possible | Medium | A `funder` due date must equal the opportunity's closing date; any other date is refused (T-10) | Eng + Product | Prompt 07 | CLOSED (fix verified locally) |
| R-160 | Reviewer decisions exist only in the API, so operations staff cannot see the application queue in the product | High | Certain | **High** | Queue and decision endpoints are authorised and tested, but no `/review` screen consumes them; until P15 a reviewer needs the API | Product + Eng | P15 | OPEN |
| R-161 | Document requirements are shown as complete because an applicant said so | Medium | Possible | Medium | The checklist item stays `blocked` while storage does not exist; nothing marks it done (T-19) | Eng | P16 | MITIGATING |
| R-162 | An operator records an integration as connected although no test ever passed, and the platform reports a working provider | High | Possible | **High** | `integration_records` carries `status <> 'CONNECTED' OR last_success_at IS NOT NULL` (migration `0024`); saving configuration records `PENDING_VERIFICATION`; `CONNECTED` is written only by a passing test; a missing credential downgrades the effective status to `DEGRADED` (U-13, U-14, U-15) | Eng | Prompt 09 | MITIGATING |
| R-163 | A provider secret is written to the database, an API response or a log line | Critical | Possible | **Critical** | The catalogue records environment variable names only; secret values are read from the environment at call time; responses expose presence, not values; tests assert a saved configuration never contains key material (U-13) | Eng | Prompt 09 | MITIGATING |
| R-164 | Support staff read applicant personal data through the administrative organisation list | High | Possible | **High** | `listOrganisationsForSupport` selects no member emails or registration identifiers; a test asserts the exact returned key set and the active member count (U-03) | Eng | Prompt 09 | MITIGATING |
| R-165 | A reviewer approves their own readiness claim and manufactures evidence | High | Possible | **High** | `recordReadinessClaimDecision` refuses when the profile belongs to the acting user, administrators included; tested (U-11) | Eng | Prompt 09 | CLOSED (fix verified locally) |
| R-166 | Audit records are altered, or an export leaks personal data | Critical | Possible | **Critical** | Audit rows are append-only with no update or delete path; metadata keys such as email, token and apikey are replaced with `[redacted]` on read; organisation and platform reads are separate gates and export additionally needs `data.export`; exports carry no metadata (U-06, U-08) | Eng + Product | Prompt 09 | MITIGATING |
| R-167 | An invitation token stolen from the database is replayed to join an organisation | High | Possible | **High** | Only a SHA-256 hash is stored; tokens expire; rotation invalidates the previous token; acceptance is single-use and audited (U-17) | Eng | Prompt 09 | MITIGATING |
| R-168 | An operator account without MFA is compromised and used to approve prices or integrations | Critical | Likely | **Critical** | Reviewer grants are explicit and checked per call, but MFA is not implemented; until P17 a password is the only factor for administrative access | Eng + Product | P17 | OPEN |
| R-169 | A live charge is made during testing | Critical | Unlikely | **High** | Provider adapters refuse live checkout even with a live key present; no charging code path exists; the billing flag is off by default and `assertPaymentSafety()` throws (C-04, C-09) | Eng + Product | P21 | MITIGATING |
