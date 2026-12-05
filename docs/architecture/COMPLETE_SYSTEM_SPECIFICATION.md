# Complete system specification

Status: specification. It describes what the system must become, and states which parts exist today.
It does not replace `SYSTEM_ARCHITECTURE.md` (what exists) or `TECHNOLOGY_DECISIONS.md` (why the
stack is what it is). Where this document and the code disagree, the code is the fact and this
document is the requirement.

## 1. Module map

### 1.1 Existing modules

| Module          | Responsibility                                               | Boundary rule                                           |
| --------------- | ------------------------------------------------------------ | ------------------------------------------------------- |
| `auth`          | Sessions, actor resolution, credentials, verification, reset | Exposes `getActor()`; nothing else reads session tables |
| `authz`         | Permission matrix, organisation roles, ownership             | Pure functions; no database access                      |
| `accounts`      | Applicant profiles, own documents metadata                   | Owns `applicant_profiles`, `documents`                  |
| `opportunities` | Registry, public reads, lifecycle transitions                | Owns `opportunities`, providers, evidence               |
| `discovery`     | Sources, retrieval, extraction, dedupe, changes              | Writes candidates only; cannot publish                  |
| `review`        | Reviewer grants, evidence decisions, verification, sweeps    | Machine contexts refused for verify/publish             |
| `contact`       | Shared validation for the public contact route               | No persistence                                          |
| `config`        | Environment contract, payment mode detection                 | Reports state, never values                             |
| `health`        | Liveness and readiness                                       | Read-only                                               |
| `database`      | Schema, repositories, migrations, seed                       | Only place that knows SQL                               |

### 1.2 Planned modules

| Module          | Responsibility                                                  | Depends on                         |
| --------------- | --------------------------------------------------------------- | ---------------------------------- |
| `profiles`      | Eligibility profiles per applicant type, completeness           | accounts, reference                |
| `assessment`    | Four-outcome matching with reasons and profile version          | profiles, opportunities            |
| `organisations` | Invitations, verification requests, type-specific fields        | authz, documents, review           |
| `documents`     | Upload, versioning, expiry, sharing, signed URLs                | storage adapter, malware scanner   |
| `applications`  | Workspaces, stages, checklists, notes                           | opportunities, documents, profiles |
| `notifications` | Email and in-app delivery, preferences, digests                 | email adapter, queue               |
| `billing`       | Plans, entitlements, subscriptions, invoices                    | payments adapter, org/user         |
| `admin`         | Console, duty-separated permissions, source and user management | everything, read-mostly            |
| `countries`     | Country profiles and launch state                               | reference                          |
| `analytics`     | Consent-gated event capture and aggregate reporting             | consent, storage                   |

Module rule: a module owns its tables. Cross-module reads go through the owning module's service. No
module may import another module's schema file.

## 2. Data model additions

Existing: 54 tables, 39 enums. Planned additions, each a migration with tests:

| Area          | Tables                                                                                                                     | Purpose                                                                       |
| ------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Profiles      | `eligibility_profiles`, `profile_attributes`, `profile_versions`                                                           | Capture applicant facts; version them so an assessment can be explained later |
| Assessment    | `assessments`, `assessment_criteria_results`                                                                               | Store outcome, reasons, criteria evaluated, profile version                   |
| Organisations | `organisation_invitations`, `organisation_verification_requests`, `organisation_identifiers`                               | Invite, verify, store registration identifiers per country                    |
| Documents     | `document_versions`, `document_shares`, `document_requirements`                                                            | Versioning, sharing, checklist derivation                                     |
| Applications  | `applications`, `application_events`, `application_documents`, `application_notes`                                         | Workspace, stage history, attachments                                         |
| Notifications | `notification_preferences`, `notification_deliveries`, `saved_searches`                                                    | Delivery state and preferences                                                |
| Billing       | `plans`, `plan_entitlements`, `subscriptions`, `subscription_events`, `invoices`, `payment_transactions`, `webhook_events` | Provider-confirmed state and reconciliation                                   |
| Admin         | `staff_roles`, `staff_permissions`, `publication_approvals`, `fraud_reports`, `support_access_grants`                      | Duty separation and approval                                                  |
| Countries     | `country_profiles`, `country_sources`, `country_document_types`                                                            | Configuration, not code branches                                              |
| Analytics     | `consent_records`, `product_events`                                                                                        | Measurement with consent                                                      |

Invariants to enforce in the database, not only in code:

- A subscription is `active` only if a provider-confirmed transaction exists for the period.
- A document version is immutable once uploaded; edits create a new version.
- An assessment references the exact profile version it used.
- A publication approval records `requested_by` and `approved_by`, and they must differ.
- A support access grant expires and records a reason.

## 3. API surface

### 3.1 Existing routes

| Route                           | Method    | Purpose                            | Auth                   |
| ------------------------------- | --------- | ---------------------------------- | ---------------------- |
| `/api/auth/register`            | POST      | Create account                     | public, rate-limited   |
| `/api/auth/verify-email`        | POST      | Consume verification token         | token                  |
| `/api/auth/forgot-password`     | POST      | Start reset                        | public, no enumeration |
| `/api/auth/reset-password`      | POST      | Complete reset                     | token                  |
| `/api/auth/resend-verification` | POST      | Resend token                       | public, rate-limited   |
| `/api/auth/[...nextauth]`       | GET/POST  | Sign-in, sign-out, session         | public                 |
| `/api/account`                  | GET/PATCH | Own account and profile            | authenticated          |
| `/api/account/documents`        | GET       | Own document metadata              | authenticated          |
| `/api/account/applications`     | GET       | Own application list (empty today) | authenticated          |
| `/api/contact`                  | POST      | Contact form                       | public, rate-limited   |
| `/api/health`                   | GET       | Liveness                           | public                 |
| `/api/health/ready`             | GET       | Readiness detail                   | public by design       |

### 3.2 Planned routes

| Route                                     | Method          | Purpose                             | Auth               | Stage       |
| ----------------------------------------- | --------------- | ----------------------------------- | ------------------ | ----------- |
| `/api/v1/opportunities`                   | GET             | Catalogue search with facets        | public             | M1          |
| `/api/v1/opportunities/[slug]`            | GET             | Record detail with evidence summary | public             | M1          |
| `/api/v1/profiles`                        | GET/POST/PATCH  | Eligibility profiles                | authenticated      | M1          |
| `/api/v1/assessments`                     | POST            | Assess profile against opportunity  | authenticated      | M1          |
| `/api/v1/organisations`                   | GET/POST        | Organisations                       | authenticated      | M1          |
| `/api/v1/organisations/[id]/members`      | GET/POST/DELETE | Membership and invitations          | org admin          | M1          |
| `/api/v1/organisations/[id]/verification` | POST            | Submit verification                 | org owner/admin    | M1          |
| `/api/v1/documents`                       | POST            | Create upload intent                | authenticated      | M2          |
| `/api/v1/documents/[id]`                  | GET/DELETE      | Metadata and signed URL             | authorised         | M2          |
| `/api/v1/applications`                    | GET/POST        | Workspaces                          | authenticated      | M2          |
| `/api/v1/applications/[id]`               | GET/PATCH       | Stage, notes, documents             | authorised         | M2          |
| `/api/v1/notifications`                   | GET/PATCH       | Preferences and inbox               | authenticated      | M2          |
| `/api/v1/billing/subscription`            | GET/POST        | Start or read subscription          | org owner          | M3          |
| `/api/v1/billing/webhook/[provider]`      | POST            | Provider webhook                    | signature          | M3          |
| `/api/v1/admin/*`                         | various         | Console operations                  | staff permission   | M4          |
| `/api/v1/integrations/ultron/*`           | GET             | Scoped read-only feed               | service credential | post-launch |

API rules: versioned from v1; JSON only; Zod validation before side effects; stable error codes;
idempotency keys on payment and document operations; no stack traces.

## 4. Permission matrix

Capabilities are granted to roles; roles are never checked directly in a page.

| Capability                | User      | Org viewer | Org member | Org admin | Org owner | Reviewer    | Staff                |
| ------------------------- | --------- | ---------- | ---------- | --------- | --------- | ----------- | -------------------- |
| Browse catalogue          | yes       | yes        | yes        | yes       | yes       | yes         | yes                  |
| Manage own profile        | yes       | yes        | yes        | yes       | yes       | yes         | yes                  |
| Create assessment         | yes       | yes        | yes        | yes       | yes       | —           | —                    |
| View org dashboard        | —         | yes        | yes        | yes       | yes       | —           | —                    |
| Create application        | —         | —          | yes        | yes       | yes       | —           | —                    |
| Upload document           | yes (own) | —          | yes        | yes       | yes       | —           | —                    |
| Invite member             | —         | —          | —          | yes       | yes       | —           | —                    |
| Submit org verification   | —         | —          | —          | yes       | yes       | —           | —                    |
| Manage subscription       | —         | —          | —          | —         | yes       | —           | —                    |
| View review queue         | —         | —          | —          | —         | —         | yes         | review lead          |
| Capture evidence          | —         | —          | —          | —         | —         | grant       | —                    |
| Verify opportunity        | —         | —          | —          | —         | —         | grant       | —                    |
| Publish opportunity       | —         | —          | —          | —         | —         | grant       | —                    |
| Suspend/withdraw          | —         | —          | —          | —         | —         | grant       | review lead          |
| Manage sources            | —         | —          | —          | —         | —         | —           | technical            |
| View audit log            | —         | —          | —          | —         | —         | own actions | per duty             |
| Manage staff roles        | —         | —          | —          | —         | —         | —           | owner only           |
| Issue refund              | —         | —          | —          | —         | —         | —           | finance              |
| Support access to account | —         | —          | —          | —         | —         | —           | support, with reason |

System contexts (`authentication`, `account_lifecycle`, `authorisation`, `background_job`,
`admin_console`, `discovery`) are separate from user roles and are narrowed per repository.

## 5. Administrative separation of duties

Four staff duties, deliberately not merged:

| Duty                     | Can                                                      | Cannot                                         |
| ------------------------ | -------------------------------------------------------- | ---------------------------------------------- |
| Technical administration | Sources, integrations, country config, health, jobs      | Publish, refund, read documents                |
| Financial administration | Plans, invoices, refunds, reconciliation                 | Publish, manage sources                        |
| Review leadership        | Queue oversight, reviewer assignment, publication policy | Refund, change staff roles                     |
| Customer support         | Account lookup, support access with reason               | Publish, refund, see documents without a grant |

A single "super admin" is rejected. Staff permissions are grants with an expiry and an audit trail.

### 5.1 Approval policy recommendation

Current behaviour: a reviewer holding `opportunity.publish` can publish alone. That is acceptable for
routine updates and **is not changed in this prompt**. The recommended policy:

| Risk tier       | Examples                                                                                                                                                          | Required approval                                                         |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| **R0 routine**  | Typo, formatting, link repair, non-substantive description edit                                                                                                   | One reviewer; audited; no second approval                                 |
| **R1 standard** | Deadline extension, amount correction, eligibility wording clarified, all consistent with the source                                                              | One reviewer with publish permission, freshness check (current behaviour) |
| **R2 high**     | First publication from a new source; funding amount increase; eligibility widening; instrument change; reopening a withdrawn record; bulk import above 20 records | Two-person: requester and approver must differ                            |
| **R3 critical** | Mass suspension, source removal, retroactive status change, restoring an archived record                                                                          | Two-person plus review-lead notification, recorded reason                 |

Implementation notes for P15: a `publication_approvals` table, a `risk_tier` computed at transition
time and stored with the decision, a rule that `approved_by != requested_by`, and a dashboard of
pending approvals. Until then, the current single-approver path stands and the risk is recorded in
the risk register.

## 6. Opportunity lifecycle

```
discovered → draft → pending_review → verified → published → expired
                                                  ↘ suspended (material change)
                                                  ↘ withdrawn (funder pulls it)
                       ↘ rejected                               ↘ archived
```

Rules: transitions declared in `ALLOWED_TRANSITIONS`; every transition writes status history and an
audit event; `verified` and `published` refuse machine contexts; publication requires a source check
within 60 days; a material change suspends automatically.

## 7. Subscription and payment lifecycle

```
trialling → active → past_due → cancelled
     ↘ active → expired (period ended without renewal)
```

| Concern        | Requirement                                                                                  |
| -------------- | -------------------------------------------------------------------------------------------- |
| Creation       | Only from a provider-confirmed payment or an explicitly recorded manual grant (finance duty) |
| Confirmation   | Webhook signature verified; event stored verbatim before processing                          |
| Idempotency    | Provider event id unique; replay is a no-op                                                  |
| Failure        | `past_due` with retry schedule; entitlements degrade at period end, never mid-period         |
| Refund         | Finance duty only; recorded with reason; entitlement recalculated                            |
| Cancellation   | User-initiated, effective at period end; immediate downgrade only on request                 |
| Invoice        | Immutable record with provider reference                                                     |
| Reconciliation | Daily comparison of provider settlements to `payment_transactions`; discrepancies alerted    |
| Live mode      | Refused unless `BILLING_LIVE_ENABLED=true` and a recorded approval exists                    |

Never: mark a payment successful before the provider confirms; store card data; retry a charge
without a recorded attempt.

## 8. AI capability specification

| Capability                 | Input                  | Output                             | Verification                                  | Human approval                         | Cost control       | Privacy                      |
| -------------------------- | ---------------------- | ---------------------------------- | --------------------------------------------- | -------------------------------------- | ------------------ | ---------------------------- |
| Opportunity classification | Page text              | Suggested type, sector, instrument | Stored as a suggestion, never a field value   | Reviewer accepts or ignores            | Per-page token cap | Page text only; no user data |
| Duplicate suggestion       | Candidate fields       | Candidate pairs with similarity    | Reviewer confirms                             | Required                               | Batch, cached      | Internal data only           |
| Eligibility explanation    | Profile + criteria     | Plain-language explanation         | Generated from stored criteria, not invented  | Shown as "explanation", not "decision" | Per-request cap    | Profile data; no training    |
| Document completeness      | Checklist + metadata   | Missing or expiring items          | Deterministic check first; AI only phrases it | Not required for facts                 | Negligible         | Metadata, not contents       |
| Drafting assistance        | User-supplied evidence | Draft text with gaps marked        | Every claim traceable to a user input         | User reviews before use                | Per-draft cap      | User content; no training    |
| Change detection summary   | Two extracted versions | Human-readable diff summary        | Deterministic diff is authoritative           | Reviewer sees both                     | Per-diff cap       | Public page text             |
| Support assistant          | Help content + ticket  | Suggested reply                    | Human sends                                   | Required                               | Per-ticket cap     | No document content          |

Global AI rules: no autonomous publication; no AI-satisfied checklist item; no external commitment;
every AI output labelled; provider must not train on CARAVAN data; a kill switch per capability.

## 9. ULTRON integration (read-only feed implemented)

CARAVAN remains independent. ULTRON is an optional private command centre.

| Concern           | Requirement                                                                           |
| ----------------- | ------------------------------------------------------------------------------------- |
| Identity          | Service credential per integration, not a user account                                |
| Scopes            | Explicit, minimal: e.g. `opportunities.read`, `metrics.read`; never `documents.read`  |
| Consent           | A user or organisation must explicitly grant access; revocable at any time            |
| Data minimisation | Aggregates and public data by default; personal data only with recorded consent       |
| Transport         | HTTPS, mutual authentication or signed requests                                       |
| Webhooks          | Signed, timestamped, replay-protected                                                 |
| Rate limits       | Per-credential quotas, separate from user limits                                      |
| Audit             | Every integration call logged with credential id and scope                            |
| Revocation        | Immediate; cached tokens invalidated                                                  |
| Prohibition       | ULTRON must never receive unrestricted access to applicant documents or customer data |

Status (2026-12-03): the read-only feed at `GET /api/v1/integrations/ultron/opportunities`
is implemented and tested — service credential, `opportunities.read` scope,
per-credential rate limit, audited reads, published rows only. Webhooks,
`metrics.read` and per-user consent grants are not implemented; see
`docs/integrations/ULTRON_FEED.md`. No ULTRON repository is modified by this
programme.

## 10. Country configuration

Specified in `docs/product/GLOBAL_EXPANSION_STRATEGY.md` §2. Summary: `country_profiles` drives
entity types, identifiers, currency, timezone, privacy regime, payment providers and launch state.
No country logic in code branches; `launch_state = disabled` blocks registration and discovery.

## 11. Security requirements specific to this system

- Every private repository call takes an `AccessContext`.
- Documents: private bucket, server-side authorisation, short-lived signed URL, malware scan,
  immutable versions.
- Payments: signature verification, idempotency, no card data, finance duty separation.
- Admin: duty separation, expiring grants, audited reasons.
- AI: no training on CARAVAN data, kill switch, per-capability budget.
- Integration: scoped credentials, consent, revocation, audit.
- All in addition to `docs/security/SECURITY_POLICY.md`.

## 12. Non-functional targets

| Target                   | Value                            |
| ------------------------ | -------------------------------- |
| Catalogue p95            | < 400 ms at 100k records         |
| Availability             | 99.5% monthly                    |
| Accessibility            | WCAG 2.2 AA                      |
| Responsive               | 320–1920 px                      |
| Recovery point objective | ≤ 5 minutes (PITR)               |
| Recovery time objective  | ≤ 4 hours                        |
| Max upload               | 25 MB per file (proposed)        |
| Session idle timeout     | Configured, enforced server-side |

## 13. Background jobs

| Job                        | Purpose                                         | Idempotent | Stage            |
| -------------------------- | ----------------------------------------------- | ---------- | ---------------- |
| `discovery:run`            | Fetch, extract, dedupe, record changes          | yes        | exists, disabled |
| `review:sweep --material`  | Classify changes, suspend, create recheck tasks | yes        | exists           |
| `review:sweep --freshness` | Flag stale records, expire past deadlines       | yes        | exists           |
| `notifications:dispatch`   | Send queued notifications                       | yes, keyed | M2               |
| `billing:reconcile`        | Compare provider settlements                    | yes        | M3               |
| `documents:expiry`         | Flag expiring documents                         | yes        | M2               |
| `metrics:rollup`           | Aggregate product metrics                       | yes        | M6               |

## 14. Integration adapters

| Adapter      | Interface                                   | Implementations                        |
| ------------ | ------------------------------------------- | -------------------------------------- |
| Email        | `send(message)`                             | `none`, `outbox`, provider (M2)        |
| Storage      | `put`, `getSignedUrl`, `delete`             | local (dev), S3-compatible (M2)        |
| Payments     | `createCheckout`, `verifyWebhook`, `refund` | Paystack, Flutterwave (M3)             |
| AI           | `complete(prompt, budget)`                  | none (later)                           |
| Funder feeds | `fetchOpportunities()`                      | CSV/JSON (exists), partner API (later) |

Every adapter reports `NOT_CONFIGURED` honestly and fails closed.

## 15. Open decisions

1. Two-person approval thresholds (§5.1) — owner.
2. Whether `partially_verified` becomes a record state.
3. Hosting region and data residency.
4. Whether funder-side application intake is in scope before launch.
5. Whether the readiness service is staffed internally or through partners.
6. Whether ULTRON integration is wanted at all, and for which data.
