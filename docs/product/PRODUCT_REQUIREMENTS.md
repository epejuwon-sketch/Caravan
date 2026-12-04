# Product requirements

Status: specification. This document states what CARAVAN must do. It does not claim that any of it
is built. Capability status lives in
[`docs/engineering/IMPLEMENTATION_STATUS.md`](../engineering/IMPLEMENTATION_STATUS.md); the
capability register holds the per-feature evidence.

Requirement status vocabulary:

- **EXISTING** — implemented in the repository today (see the capability register for evidence).
- **PARTIAL** — some of the requirement exists; the gap is named.
- **SPECIFIED** — specified here, not built.

## 1. Product statement

CARAVAN is funding and opportunity infrastructure. It takes a person or an organisation from "I need
funding" to "I applied, and I know what happened", without ever presenting an unverified listing as
fact.

The product is one value chain. Each stage is a capability with its own data, permissions and
failure modes; none of them is a marketing page.

```
DISCOVER → VERIFY → QUALIFY → PREPARE → APPLY → TRACK → GROW
```

| Stage    | What it means                                                                    | Primary user        | Status                                       |
| -------- | -------------------------------------------------------------------------------- | ------------------- | -------------------------------------------- |
| Discover | Find candidate opportunities from registered, allow-listed sources               | Applicant, operator | PARTIAL (pipeline exists, disabled, no data) |
| Verify   | A named human establishes that the opportunity is real, current and as described | Reviewer            | EXISTING (no data)                           |
| Qualify  | Decide whether _this_ applicant is eligible, and explain why                     | Applicant           | SPECIFIED                                    |
| Prepare  | Assemble the documents and answers an application needs                          | Applicant           | SPECIFIED                                    |
| Apply    | Submit to the funder, or record that the applicant submitted                     | Applicant           | SPECIFIED                                    |
| Track    | Know the status of every application and every deadline                          | Applicant           | SPECIFIED                                    |
| Grow     | Use outcomes to improve the next application and the platform's matching         | Applicant, operator | SPECIFIED                                    |

The chain is the product. A user who can discover but not qualify, or qualify but not prepare, gets
a directory — which is what competitors already sell.

## 2. Product principles (binding on every requirement)

1. **A listing is a claim with a source.** No source, no listing.
2. **A machine may discover; only a person may verify.** Automated discovery never implies
   verification.
3. **Eligibility is a judgement with reasons, never a badge.** "Eligible", "potentially eligible",
   "ineligible" and "insufficient information" are distinct and must be shown as such.
4. **Instruments are never conflated.** A loan is not a grant; equity is not a grant; a tender is a
   contract. The label follows the instrument.
5. **Unstated means unstated.** The interface says "not stated" rather than guessing.
6. **Segment-specific, not one generic dashboard.** An individual, an SME, an NGO and a hospital see
   different questions, documents and next actions.
7. **Private by default.** Documents and application data are visible only to the applicant and
   authorised staff.
8. **Fail closed and say so.** An unconfigured subsystem reports `NOT_CONFIGURED`; it never pretends.

## 3. Functional requirements

Identifiers are stable; later prompts reference them. "Prompt" is the repository roadmap stage
(`CARAVAN_IMPLEMENTATION_ROADMAP.md`), not the ten-prompt owner programme.

### 3.1 Discovery (FR-DIS)

| ID        | Requirement                                                                                       | Status                               | Prompt |
| --------- | ------------------------------------------------------------------------------------------------- | ------------------------------------ | ------ |
| FR-DIS-01 | Register a source with owner, domain allow-list, reliability tier and check interval              | EXISTING                             | P07    |
| FR-DIS-02 | Retrieve a source page with an SSRF-safe client, size and redirect limits, and a named user agent | EXISTING (disabled)                  | P07    |
| FR-DIS-03 | Extract candidate fields deterministically and record `not_stated` rather than guessing           | EXISTING                             | P07    |
| FR-DIS-04 | Store candidates with URL, canonical URL, content hash, method and excerpt                        | EXISTING                             | P07    |
| FR-DIS-05 | Detect duplicates against existing opportunities and other candidates                             | EXISTING                             | P07    |
| FR-DIS-06 | Record field-level change between successive fetches, classified material or presentational       | EXISTING                             | P07    |
| FR-DIS-07 | Run discovery on a schedule without a human triggering it                                         | SPECIFIED                            | P18    |
| FR-DIS-08 | Import curated CSV/JSON as drafts                                                                 | EXISTING                             | P07    |
| FR-DIS-09 | Accept partner API feeds behind an adapter interface                                              | SPECIFIED                            | P20    |
| FR-DIS-10 | Report per-source health: last success, consecutive failures, yield                               | PARTIAL (fields exist, no dashboard) | P15    |
| FR-DIS-11 | Expand coverage by country and sector without code changes                                        | SPECIFIED                            | P20    |

### 3.2 Verification (FR-VER)

| ID        | Requirement                                                                                 | Status                                                 | Prompt |
| --------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------ |
| FR-VER-01 | Reviewer authority as a grant with per-action permissions, provisioned by CLI only          | EXISTING                                               | P08    |
| FR-VER-02 | Seven-item checklist; funder identity, programme identity and availability cannot be waived | EXISTING                                               | P08    |
| FR-VER-03 | Evidence as quoted text, accepted or rejected by a named reviewer                           | EXISTING                                               | P08    |
| FR-VER-04 | Verification and publication as separate permissions                                        | EXISTING                                               | P08    |
| FR-VER-05 | Publication gated on a source check within 60 days                                          | EXISTING                                               | P08    |
| FR-VER-06 | Automatic suspension on a material change; recheck tasks                                    | EXISTING                                               | P08    |
| FR-VER-07 | Public display of last-checked date and source link                                         | EXISTING                                               | P08    |
| FR-VER-08 | Two-person approval for high-risk changes                                                   | SPECIFIED (recommendation in the system specification) | P15    |
| FR-VER-09 | Fraud reporting by any user, with triage                                                    | SPECIFIED                                              | P15    |
| FR-VER-10 | Reviewer workload and turnaround reporting                                                  | SPECIFIED                                              | P15    |

### 3.3 Qualification and matching (FR-MAT)

| ID        | Requirement                                                                            | Status                                         | Prompt |
| --------- | -------------------------------------------------------------------------------------- | ---------------------------------------------- | ------ |
| FR-MAT-01 | Capture an eligibility profile per applicant type (individual, business, institution)  | PARTIAL (applicant profiles exist; no scoring) | P10    |
| FR-MAT-02 | Evaluate each opportunity against a profile and return one of four outcomes            | SPECIFIED                                      | P10    |
| FR-MAT-03 | Explain every outcome with the criteria that drove it                                  | SPECIFIED                                      | P10    |
| FR-MAT-04 | Distinguish a hard criterion (stated by the funder) from a soft preference             | SPECIFIED                                      | P10    |
| FR-MAT-05 | Never present an uncertain result as confirmed eligibility                             | SPECIFIED                                      | P10    |
| FR-MAT-06 | Store the profile version used for each assessment, so a result can be explained later | SPECIFIED                                      | P10    |
| FR-MAT-07 | Handle multiple applicant profiles per organisation                                    | SPECIFIED                                      | P10    |
| FR-MAT-08 | Let a user correct their profile and see the result change                             | SPECIFIED                                      | P10    |

### 3.4 Preparation and documents (FR-PRE)

| ID        | Requirement                                                                                | Status    | Prompt         |
| --------- | ------------------------------------------------------------------------------------------ | --------- | -------------- |
| FR-PRE-01 | Derive a document checklist from the opportunity's stated requirements                     | SPECIFIED | P11            |
| FR-PRE-02 | Upload a document to private storage with type, size and malware validation                | SPECIFIED | P11            |
| FR-PRE-03 | Version a document and keep the history                                                    | SPECIFIED | P11            |
| FR-PRE-04 | Track expiry (registration certificates, audited accounts, tax clearance)                  | SPECIFIED | P11            |
| FR-PRE-05 | Share a document within an organisation by role, never across organisations                | SPECIFIED | P11            |
| FR-PRE-06 | Reuse a document across applications                                                       | SPECIFIED | P11            |
| FR-PRE-07 | Show completeness: present, missing, expiring, rejected                                    | SPECIFIED | P11            |
| FR-PRE-08 | Serve documents only after a server-side authorisation check, via a short-lived signed URL | SPECIFIED | P11            |
| FR-PRE-09 | Assist drafting using only user-supplied evidence, and mark every gap explicitly           | SPECIFIED | P11 (AI later) |

### 3.5 Applications and tracking (FR-APP)

| ID        | Requirement                                                                                 | Status    | Prompt                 |
| --------- | ------------------------------------------------------------------------------------------- | --------- | ---------------------- |
| FR-APP-01 | Create an application workspace for one opportunity and one applicant profile               | SPECIFIED | P11                    |
| FR-APP-02 | Record submission method, date, reference and outcome                                       | SPECIFIED | P11                    |
| FR-APP-03 | Track stages: preparing, ready, submitted, shortlisted, awarded, rejected, withdrawn        | SPECIFIED | P11                    |
| FR-APP-04 | Attach notes and reminders per application                                                  | SPECIFIED | P11                    |
| FR-APP-05 | Never submit to a funder on the user's behalf without explicit per-application confirmation | SPECIFIED | Not planned for launch |
| FR-APP-06 | Report outcomes in aggregate without exposing any applicant's identity                      | SPECIFIED | P19                    |

### 3.6 Organisation and tenancy (FR-ORG)

| ID        | Requirement                                                                                  | Status                        | Prompt |
| --------- | -------------------------------------------------------------------------------------------- | ----------------------------- | ------ |
| FR-ORG-01 | Many users per organisation, many organisations per user                                     | EXISTING (data model and API) | P05    |
| FR-ORG-02 | Roles: owner, admin, member, viewer, with a grant ceiling                                    | EXISTING                      | P05    |
| FR-ORG-03 | Invite a member by email, with an expiring token                                             | SPECIFIED                     | P10    |
| FR-ORG-04 | Organisation verification: registration number, regulator, evidence, reviewer decision       | SPECIFIED                     | P10    |
| FR-ORG-05 | Distinguish "claimed" from "verified" organisation, publicly and internally                  | SPECIFIED                     | P10    |
| FR-ORG-06 | Organisation profile by type (business, NGO, hospital, university) with type-specific fields | SPECIFIED                     | P10    |

### 3.7 Commercial (FR-COM)

| ID        | Requirement                                                                 | Status           | Prompt |
| --------- | --------------------------------------------------------------------------- | ---------------- | ------ |
| FR-COM-01 | Plans and entitlements with a single source of truth                        | SPECIFIED        | P13    |
| FR-COM-02 | Enforce entitlement limits server-side, not in the interface                | SPECIFIED        | P13    |
| FR-COM-03 | Subscription state machine: trialling, active, past due, cancelled, expired | SPECIFIED        | P13    |
| FR-COM-04 | Provider-confirmed payment only; no optimistic success                      | SPECIFIED        | P14    |
| FR-COM-05 | Verified webhooks with idempotency and replay protection                    | SPECIFIED        | P14    |
| FR-COM-06 | Invoice records and a reconciliation report                                 | SPECIFIED        | P14    |
| FR-COM-07 | Live billing disabled unless a recorded approval exists                     | EXISTING (guard) | P14    |

### 3.8 Administration and governance (FR-ADM)

| ID        | Requirement                                                                 | Status                                       | Prompt |
| --------- | --------------------------------------------------------------------------- | -------------------------------------------- | ------ |
| FR-ADM-01 | Admin console with separated duties (technical, financial, review, support) | SPECIFIED                                    | P15    |
| FR-ADM-02 | Permission matrix enforced server-side, never by hiding a button            | SPECIFIED                                    | P15    |
| FR-ADM-03 | Every administrative action audited with actor, reason and request id       | PARTIAL (audit exists; no admin actions yet) | P15    |
| FR-ADM-04 | Source management, including suspension and removal                         | SPECIFIED                                    | P15    |
| FR-ADM-05 | Country configuration management                                            | SPECIFIED                                    | P20    |
| FR-ADM-06 | Support access to a user's data only with a recorded reason and consent     | SPECIFIED                                    | P15    |

### 3.9 Intelligence and AI (FR-AI)

| ID       | Requirement                                                               | Status    | Prompt |
| -------- | ------------------------------------------------------------------------- | --------- | ------ |
| FR-AI-01 | AI output is stored as a claim or a suggestion, never as a fact           | SPECIFIED | P11+   |
| FR-AI-02 | AI can never satisfy a checklist item, move a status or publish           | SPECIFIED | P11+   |
| FR-AI-03 | Every AI-assisted output is labelled and traceable to its input           | SPECIFIED | P11+   |
| FR-AI-04 | No provider may train on CARAVAN data; contractual and technical controls | SPECIFIED | P17    |
| FR-AI-05 | Per-feature cost ceiling and usage accounting                             | SPECIFIED | P18    |

### 3.10 Integrations (FR-INT)

| ID        | Requirement                                                      | Status                            | Prompt       |
| --------- | ---------------------------------------------------------------- | --------------------------------- | ------------ |
| FR-INT-01 | Email transport behind an adapter; outbox in development         | EXISTING (outbox only)            | P12          |
| FR-INT-02 | Object storage behind an adapter; private bucket                 | SPECIFIED                         | P11          |
| FR-INT-03 | Payment adapters for Paystack and Flutterwave, sandbox only      | SPECIFIED (mode detection exists) | P14          |
| FR-INT-04 | ULTRON read-only integration with scoped credentials and consent | SPECIFIED                         | After launch |
| FR-INT-05 | Public API with versioning, keys, quotas and audit               | SPECIFIED                         | Post-launch  |

## 4. Non-functional requirements

| ID     | Requirement                        | Target                                                                  | Status                                      |
| ------ | ---------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------- |
| NFR-01 | Catalogue page p95 server response | < 400 ms at 100k published records                                      | SPECIFIED                                   |
| NFR-02 | Availability                       | 99.5% monthly after launch                                              | SPECIFIED                                   |
| NFR-03 | Accessibility                      | WCAG 2.2 AA on all public and applicant surfaces                        | PARTIAL (baseline checks only)              |
| NFR-04 | Responsive                         | 320 px to 1920 px without horizontal scroll                             | PARTIAL (smoke tests on three widths)       |
| NFR-05 | Data durability                    | PITR with a tested restore                                              | SPECIFIED                                   |
| NFR-06 | Privacy                            | NDPA and UK GDPR engineering controls before launch                     | PARTIAL                                     |
| NFR-07 | Observability                      | Error tracking, uptime, job alerts before launch                        | SPECIFIED                                   |
| NFR-08 | Test coverage                      | Every refusal path tested; no unverified claim of coverage percentage   | PARTIAL                                     |
| NFR-09 | Localisation readiness             | Country, currency, timezone and regulator configuration, not hardcoding | PARTIAL (currency and country tables exist) |
| NFR-10 | Performance on slow networks       | Usable on a 3G connection with images deferred                          | SPECIFIED                                   |

## 5. Out of scope for the first release

- Submitting applications directly into funders' systems on the applicant's behalf.
- Lending, custody of funds, or acting as a payment intermediary between funder and applicant.
- Legal, financial or tax advice.
- Guaranteeing funding outcomes.
- Autonomous publication of any opportunity.
- Selling applicant data or documents.

## 6. Traceability

| Stage       | Requirements         | Repository stage   |
| ----------- | -------------------- | ------------------ |
| Discover    | FR-DIS-01…11         | P07, P09, P18, P20 |
| Verify      | FR-VER-01…10         | P08, P15           |
| Qualify     | FR-MAT-01…08         | P10                |
| Prepare     | FR-PRE-01…09         | P11                |
| Apply/Track | FR-APP-01…06         | P11, P19           |
| Grow        | FR-APP-06, FR-MAT-06 | P19                |
| Commercial  | FR-COM-01…07         | P13, P14           |
| Governance  | FR-ADM-01…06         | P15, P17           |

No requirement in this document is satisfied by a marketing page. A requirement is met when the
behaviour exists, the refusal paths are tested and the status is recorded in the capability register.
