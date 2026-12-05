# CARAVAN data protection package

Status: **working draft for review**. Not legal advice. Every claim below is
traceable to a table in `src/modules/database/schema/` or to a file named in the
text, so a reviewer can check it rather than trust it.

Reviewed: 2026-12-05. Owning programme stage: P20.

## 1. Roles

| Role             | Entity                       | Notes                                                                                                                                                                                      |
| ---------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Controller       | The CARAVAN operating entity | Not yet registered or named. The privacy notice says so instead of inventing a name.                                                                                                       |
| Processor        | None engaged                 | No hosting, database, email, storage or payment provider is configured. `GET /api/health` reports `NOT_CONFIGURED` for `payments`, `storage`, `email`, `rateLimit`, `mfa` and `scheduler`. |
| Joint controller | None                         | No feature shares a decision with a funder.                                                                                                                                                |

A processor is added to this table only when its credentials exist in the
deployment and its health state is `READY`. The integration registry
(`src/modules/integrations/`) records the approved provider, the approver and the
approval time for each one.

## 2. What is processed

The inventory lists personal-data tables that exist in the schema today. Tables
that hold public reference data (countries, sectors, currencies, categories) are
omitted.

| Table                                                                                                                                                                                                                                                                                    | Personal data                                                                                                       | Purpose                                         | Lawful basis (NDPA 2023 / UK GDPR)                            | Retention                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `users`                                                                                                                                                                                                                                                                                  | Email address, normalised email, display name, locale, country, timezone, status, `email_verified_at`, `deleted_at` | Account identity and sign-in                    | Contract (account service)                                    | Account life plus the erasure procedure in §5                                                                                                          |
| `auth_credentials`                                                                                                                                                                                                                                                                       | Password hash (scrypt/argon parameters, never the password)                                                         | Authentication                                  | Contract                                                      | Deleted with the account                                                                                                                               |
| `auth_sessions`                                                                                                                                                                                                                                                                          | Session id, user id, expiry, revocation reason                                                                      | Keeping a signed-in session                     | Contract, security (legitimate interests)                     | Deleted after `expires_at` by the retention job (`expired-auth-sessions`, ENFORCED)                                                                    |
| `auth_tokens`                                                                                                                                                                                                                                                                            | Hashed verification, reset and invitation tokens                                                                    | Email verification, password reset, invitations | Contract, security                                            | Deleted after expiry by the retention job (`expired-auth-tokens`, ENFORCED)                                                                            |
| `mfa_recovery_codes`                                                                                                                                                                                                                                                                     | Hashed recovery codes, use timestamps                                                                               | Account recovery                                | Contract, security                                            | Deleted with the account                                                                                                                               |
| `applicant_profiles`                                                                                                                                                                                                                                                                     | Country, region, city, headline, background, applicant type                                                         | Matching an applicant to opportunities          | Consent, given when the profile is saved                      | Until the applicant deletes it or requests erasure                                                                                                     |
| `applicant_profile_categories`                                                                                                                                                                                                                                                           | Selected categories                                                                                                 | Matching                                        | Consent                                                       | With the profile                                                                                                                                       |
| `eligibility_profiles`, `eligibility_profile_versions`, `eligibility_profile_field_states`, `eligibility_profile_sectors`                                                                                                                                                                | Eligibility answers, including free text                                                                            | Readiness assessment                            | Consent                                                       | Versioned; erased with the profile                                                                                                                     |
| `organisations`                                                                                                                                                                                                                                                                          | Legal name, display name, registration identifier, website, description, size, sector, location                     | Organisation profile                            | Contract                                                      | Until archived or erased                                                                                                                               |
| `organisation_memberships`                                                                                                                                                                                                                                                               | User-to-organisation role                                                                                           | Access control                                  | Contract, legitimate interests                                | Removed when membership ends                                                                                                                           |
| `organisation_invitations`                                                                                                                                                                                                                                                               | Invitee email, inviter, token hash, expiry                                                                          | Inviting a colleague                            | Contract                                                      | Deleted after expiry                                                                                                                                   |
| `applications`, `application_responses`, `application_response_versions`, `application_notes`, `application_tasks`, `application_questions`, `application_budget_items`, `application_funding_requests`, `application_awards`, `application_disbursements`, `application_status_history` | Applicant statements, budget figures, award and disbursement records, reviewer notes                                | Preparing and reviewing an application          | Contract; legal obligation for award and disbursement records | `applications` is **PROTECTED** in the retention schedule: erased only through an approved erasure request. Financial rows are never deleted by a job. |
| `documents`                                                                                                                                                                                                                                                                              | File name, MIME type, size, storage key, verification status                                                        | Applicant documents                             | Consent                                                       | `BLOCKED` in the retention schedule: no storage provider is configured, so no upload path exists. The table is empty in practice.                      |
| `readiness_assessments`, `readiness_requirement_claims`                                                                                                                                                                                                                                  | Requirement-by-requirement answers and evidence references                                                          | Application readiness                           | Consent                                                       | With the assessment                                                                                                                                    |
| `audit_events`, `reviewer_events`                                                                                                                                                                                                                                                        | Actor user id, action, entity, reason, metadata                                                                     | Security and accountability                     | Legal obligation, legitimate interests                        | **PROTECTED**: append-only, never deleted or rewritten                                                                                                 |
| `review_decisions`, `evidence_decisions`, `opportunity_verifications`                                                                                                                                                                                                                    | Reviewer id, decision, reason                                                                                       | Publication accountability                      | Legitimate interests, legal obligation                        | **PROTECTED**                                                                                                                                          |
| `subscriptions`, `invoices`, `invoice_line_items`, `payment_events`, `subscription_events`, `usage_events`                                                                                                                                                                               | Billing account, plan, amounts, provider references                                                                 | Billing                                         | Contract, legal obligation                                    | **PROTECTED**. No payment provider is configured, so these tables are empty in practice.                                                               |
| `ai_invocations`, `ai_suggestions`                                                                                                                                                                                                                                                       | Provider, model, token counts, latency, cost; **no prompt text and no model output**                                | Cost and quality accounting                     | Legitimate interests                                          | Not yet scheduled; contains no personal data by design (see `src/modules/database/schema/intelligence.ts`)                                             |
| `rate_limit_counters`                                                                                                                                                                                                                                                                    | Key derived from the request, window, count                                                                         | Abuse prevention                                | Legitimate interests                                          | Rolling window, deleted by the limiter                                                                                                                 |

Notes that matter for a reviewer:

- **Prompts are not stored.** `ai_invocations` records `prompt_chars` and
  `prompt_version`, not the prompt.
- **Contact messages are not stored.** `POST /api/contact` validates input and
  refuses to pretend it delivered anything while email is `NOT_CONFIGURED`.
- **No analytics or advertising cookies are set.** No analytics vendor is
  configured.
- **Consent records.** Consent is captured as the act of saving a profile field;
  there is no separate consent ledger with a timestamp per purpose. That is a
  gap recorded as R-118 in the risk register, not a claim of compliance.

## 3. International transfers

No transfer takes place today because no processor is engaged. Before any
processor outside Nigeria is engaged, the transfer needs a documented basis
(NDPA adequacy or contractual safeguards; UK GDPR adequacy regulations or the
International Data Transfer Agreement). The processor register must name the
mechanism before the credential is added.

## 4. Data subject requests

| Request                 | Today                                                       | Target                                                         |
| ----------------------- | ----------------------------------------------------------- | -------------------------------------------------------------- |
| Access / portability    | Operator-run SQL export; no self-service                    | `POST /api/privacy/export` returning a machine-readable bundle |
| Rectification           | Self-service for profile fields; support for account fields | Unchanged, plus a support route that is recorded               |
| Erasure                 | Operator-run, with an approved reason                       | `POST /api/privacy/delete` with a cooling-off period           |
| Restriction / objection | Handled by support                                          | Recorded in the audit trail                                    |
| Withdraw consent        | Delete the profile field or the profile                     | Same, with a recorded timestamp                                |

Response deadline: one month under NDPA 2023 and UK GDPR, extendable by two
months for complex requests. Every request must be logged in `audit_events` with
the requester, the decision and the reason.

Identity is verified before any export or erasure. A request from one account is
never answered with another account's data, and an organisation member never
sees another organisation's records.

## 5. Erasure procedure (operator, today)

1. Confirm the requester controls the account (signed-in session, or a verified
   email reply from the address on file).
2. Record the request as an `audit_events` row of type `privacy.erasure_requested`
   with the reason.
3. Decide what can be erased:
   - **Erased**: profile fields, eligibility answers, readiness assessments,
     saved opportunities, sessions, tokens, recovery codes.
   - **Retained**: applications and financial records that support a funding
     decision or a legal obligation; audit rows, which are append-only.
4. Replace identifying fields with a tombstone (`users.status = 'deleted'`,
   `users.deleted_at`), clear `display_name`, and keep the email only if a legal
   obligation requires it.
5. Record the completion as `privacy.erasure_completed` with what was kept and
   why.

## 6. Personal data breach

1. Contain: revoke sessions, rotate the affected credential, close the exposure.
2. Assess: what data, whose, how many, and whether it is likely to result in a
   risk to rights and freedoms.
3. Notify: the Nigeria Data Protection Commission within 72 hours where the
   threshold is met; the Information Commissioner's Office within 72 hours where
   UK GDPR applies. Record the decision either way.
4. Inform affected people without undue delay where there is a high risk.
5. Record the incident, the timeline and the remediation in `audit_events`.

## 7. DPIA screening

A full DPIA is required before: document upload is enabled; payments go live;
profiling that affects access to funding is automated; or special-category data
is processed. None of those is enabled today. Screening is recorded here so the
decision is not made by omission.

## 8. Children

The service is aimed at adults and organisations. Registration requires an
explicit "I am 18 or over" confirmation: `registerSchema` refuses a missing or
false value, the form marks the checkbox required, and the resulting
`auth.registered` audit event records `ageConfirmed: true`. That is an
attestation, not verification — no identity or age document is checked, and none
is collected.

Before any feature that could attract minors (for example, individual
scholarships), a real age-assurance step and an appropriate lawful basis are
required. Until then, no opportunity may be published that targets under-18
applicants, and reviewers must reject such a submission.

## 9. Open gaps

| Gap                                                      | Severity              | Tracking           |
| -------------------------------------------------------- | --------------------- | ------------------ |
| No self-service export or erasure                        | High                  | R-118              |
| No consent ledger with timestamps per purpose            | Medium                | R-118              |
| No published controller identity or DPO contact          | High (launch blocker) | R-120              |
| No processor agreements, because no processor is engaged | Blocked               | R-120              |
| Document retention class blocked until storage exists    | Medium                | Retention schedule |
| Under-18: attestation only, no age assurance             | Medium                | R-119              |
