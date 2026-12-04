# User journeys

Five journeys, one per applicant class, each specifying user actions, system responsibilities,
required information, permissions, validation, failure conditions and completion criteria.

Status: specification. Today only the account and reviewer journeys exist in code; the applicant
journeys beyond registration are not built.

Notation: `J1.3` is a step. "System" means a server-side responsibility, never a client-side check.

## 1. Individual journey (J1)

Registration → profile → eligibility profile → discovery → assessment → preparation → tracking.

| #     | User action                       | System responsibility                                                            | Required information                                    | Permission                      | Validation                                                                                         | Failure condition                                                                  |
| ----- | --------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| J1.1  | Register with email and password  | Create account, hash password, issue verification token, send mail               | Email, password, name, country                          | public                          | Email format, password policy, duplicate email handled without disclosure                          | Email transport unconfigured → refuse registration and say why; never fake success |
| J1.2  | Verify email                      | Consume single-use token, mark verified                                          | Token                                                   | holder of token                 | Token exists, unused, unexpired                                                                    | Expired token → offer resend; used token → refuse                                  |
| J1.3  | Sign in                           | Verify credentials, create session, record auth event                            | Email, password                                         | public                          | Lockout after repeated failures; identical response for unknown user                               | Suspended account → refuse with a generic message                                  |
| J1.4  | Create applicant profile          | Store profile, mark completeness                                                 | Applicant type, country, state, sector interests, stage | authenticated, own profile only | Country and state must exist in reference data; type must be a known value                         | Incomplete profile → show what is missing, never block browsing                    |
| J1.5  | Browse the catalogue              | Return published, unexpired records                                              | —                                                       | public                          | Published-only filter; closing-date filter                                                         | No data → honest empty state, not sample listings                                  |
| J1.6  | Request an eligibility assessment | Evaluate profile against opportunity criteria; store outcome and profile version | Profile, opportunity                                    | authenticated, own profile      | Refuse if profile lacks required fields; return "insufficient information" with the missing fields | Assessment engine unavailable → say so, do not guess                               |
| J1.7  | Read the assessment               | Show outcome, reasons, criteria met and unmet                                    | —                                                       | owner of the assessment         | Never render "eligible" unless every hard criterion is satisfied by stated data                    | Criteria unstated by the funder → show "potentially eligible" with the gap named   |
| J1.8  | Open the preparation checklist    | Derive required documents from the opportunity                                   | —                                                       | authenticated, owner            | Every item traces to a stated requirement or is marked "not stated by funder"                      | No stated requirements → say so rather than inventing a checklist                  |
| J1.9  | Upload a document                 | Validate, scan, store privately, record checksum                                 | File, category                                          | authenticated, owner            | Type, size, magic bytes, malware scan                                                              | Scan fails → quarantine, tell the user, never serve the file                       |
| J1.10 | Track an application              | Create workspace, record status and dates                                        | Opportunity, profile, submission details                | authenticated, owner            | Status transitions validated                                                                       | Duplicate application to the same opportunity → warn, allow with confirmation      |

**Completion criteria.** The user has at least one application workspace with a complete document set
and a recorded deadline, or has deliberately decided not to apply.

## 2. Business journey (J2)

Registration → business profile → organisation verification → readiness assessment → matching →
document preparation → application management.

| #    | User action                          | System responsibility                                           | Required information                                                  | Permission           | Validation                                                                             | Failure condition                                                |
| ---- | ------------------------------------ | --------------------------------------------------------------- | --------------------------------------------------------------------- | -------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| J2.1 | Create an organisation               | Create org, make creator owner                                  | Legal name, type, country, registration number (optional at creation) | authenticated        | Name and type required; registration number format checked per country                 | Duplicate organisation → offer to claim rather than duplicate    |
| J2.2 | Invite a colleague                   | Issue expiring invitation, send mail                            | Email, role                                                           | owner or admin       | Cannot grant a role above own level; cannot invite outside seat limit                  | Seat limit reached → explain the plan limit and the upgrade path |
| J2.3 | Complete the business profile        | Store type-specific fields, compute completeness                | Sector, stage, employees, revenue band, years trading                 | owner, admin, member | Enumerations validated; revenue band stored as a band, never a fabricated exact figure | Missing mandatory field → block verification, not browsing       |
| J2.4 | Submit for organisation verification | Create a verification request with evidence                     | Registration certificate, regulator, evidence documents               | owner, admin         | Document must be present and unexpired; evidence must be quoted or attached            | Reviewer rejects → show reason, allow resubmission               |
| J2.5 | Run a readiness assessment           | Evaluate against a target opportunity set; identify gaps        | Profile, documents                                                    | owner, admin, member | Gaps must name the missing item                                                        | No documents → report gaps, do not score                         |
| J2.6 | Match to opportunities               | Return eligible, potentially eligible, ineligible, insufficient | Profile                                                               | owner, admin, member | Hard criteria must be satisfied for "eligible"                                         | Stale opportunity → exclude and flag                             |
| J2.7 | Manage applications                  | Create, assign owner, track status                              | Application details                                                   | org roles            | Assignment only to org members                                                         | Removed member → reassign or block                               |

**Completion criteria.** The organisation is verified, has at least one complete application pack,
and at least one named person is accountable for it.

## 3. NGO journey (J3)

Registration → organisation profile → governance documentation → programme eligibility → grant
discovery → application preparation → reporting readiness.

| #    | User action                       | System responsibility                                    | Required information                                         | Permission       | Validation                                               | Failure condition                                                 |
| ---- | --------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------ | ---------------- | -------------------------------------------------------- | ----------------------------------------------------------------- |
| J3.1 | Create organisation with type NGO | Apply NGO-specific field set                             | Registration number, regulator, year founded, thematic areas | owner            | Regulator must be a known value for the country          | Unknown regulator → allow "other" with a note, flagged for review |
| J3.2 | Upload governance pack            | Categorise and version documents                         | Certificate, constitution, board list, audits, policies      | owner, admin     | Each document has a category and expiry where applicable | Expired audit → mark expired, keep history                        |
| J3.3 | Set programme focus               | Store thematic areas and geographies                     | Sectors, states, beneficiary groups                          | owner, admin     | Must map to taxonomy                                     | Free-text only → not usable for matching, prompt for taxonomy     |
| J3.4 | Discover donor calls              | Filter by donor type, country eligibility, thematic area | —                                                            | member and above | Published-only                                           | Closed call → excluded                                            |
| J3.5 | Prepare an application            | Checklist by donor requirement, shared workspace         | —                                                            | org roles        | Required documents enforced before "ready"               | Missing mandatory document → cannot mark ready                    |
| J3.6 | Record reporting obligations      | Capture reporting requirements at award                  | Reporting cadence, formats                                   | owner, admin     | Free text with structure                                 | Not stated by donor → record as unknown                           |

**Completion criteria.** The organisation holds a current governance pack and at least one
application marked ready, with reporting obligations recorded for anything awarded.

## 4. Hospital and healthcare journey (J4)

Registration → institution profile → healthcare classification → funding requirements → matching →
application management.

| #    | User action                 | System responsibility                                           | Required information                                                       | Permission       | Validation                                                   | Failure condition                                     |
| ---- | --------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------- | ---------------- | ------------------------------------------------------------ | ----------------------------------------------------- |
| J4.1 | Create institution          | Create org with healthcare type                                 | Ownership (public/private/mission), facility level, regulator registration | owner            | Facility level from a controlled list                        | Public ownership → flag procurement route requirement |
| J4.2 | Classify funding need       | Capture purpose: equipment, infrastructure, programme, research | Purpose, estimated amount, currency                                        | owner, admin     | Amount as a band or exact integer minor units, never a guess | Amount unknown → allow "not stated"                   |
| J4.3 | Match to healthcare funding | Filter by purpose, geography, instrument                        | —                                                                          | member and above | Public funding must show procurement route                   | Instrument unknown → exclude from "eligible"          |
| J4.4 | Assemble procurement pack   | Checklist including procurement and clinical approvals          | —                                                                          | org roles        | Approval documents tracked separately from funding documents | Missing approval → cannot mark ready                  |
| J4.5 | Track the application       | Status, reference, dates                                        | —                                                                          | org roles        | —                                                            | —                                                     |

**Completion criteria.** A healthcare funding need is matched to at least one verified opportunity
with the correct procurement route identified.

## 5. Enterprise journey (J5)

Enterprise onboarding → organisation verification → team management → multiple applicant profiles →
funding intelligence → reporting → enterprise administration.

| #    | User action                        | System responsibility                                                 | Required information                 | Permission                                | Validation                                           | Failure condition                            |
| ---- | ---------------------------------- | --------------------------------------------------------------------- | ------------------------------------ | ----------------------------------------- | ---------------------------------------------------- | -------------------------------------------- |
| J5.1 | Request enterprise onboarding      | Create a contract record, provision the org, assign a success contact | Legal entity, billing contact, seats | CARAVAN staff (financial + support roles) | Contract reference required before seats are granted | No contract → trial only                     |
| J5.2 | Verify the organisation            | Same verification path as J2.4, with corporate evidence               | Registration, tax, ownership         | owner, admin                              | Evidence must be current                             | Rejected → reason recorded                   |
| J5.3 | Manage teams                       | Sub-units, roles, seat allocation                                     | Team names, members                  | owner, admin                              | Seat count enforced server-side                      | Over seat limit → block new invites          |
| J5.4 | Create multiple applicant profiles | Profiles per business unit or programme                               | Profile fields per unit              | owner, admin                              | Each profile independently complete                  | —                                            |
| J5.5 | Use funding intelligence           | Portfolio view of matches, deadlines, gaps                            | —                                    | admin and above                           | Aggregates only; no cross-tenant leakage             | —                                            |
| J5.6 | Export reporting                   | Aggregate, anonymised report                                          | Period                               | owner, admin                              | No personal data in exports unless explicitly scoped | Export includes PII without a basis → refuse |
| J5.7 | Administer the account             | Billing, seats, SSO (later), audit export                             | —                                    | owner                                     | Financial actions separated from review actions      | —                                            |

**Completion criteria.** The enterprise can show, per business unit, which opportunities were
matched, which applications are in flight and what the aggregate outcome was.

## 6. Reviewer journey (J6) — exists today

Queue → record → evidence → checklist → decision → audit.

| #    | Step                     | System responsibility                                    | Permission                  |
| ---- | ------------------------ | -------------------------------------------------------- | --------------------------- |
| J6.1 | Open `/review`           | Show queue with category and status filters              | any reviewer grant          |
| J6.2 | Open a record            | Show source, claims, history, conflicts                  | any reviewer grant          |
| J6.3 | Capture evidence         | Snapshot, content hash, archived copy, extractor version | `evidence.capture`          |
| J6.4 | Accept or reject a claim | Record decision, reason, identity, append-only           | `evidence.decide`           |
| J6.5 | Complete the checklist   | Refuse waivers on identity, programme, availability      | `review_opportunity.verify` |
| J6.6 | Verify                   | Move to `verified`, store checklist snapshot             | `review_opportunity.verify` |
| J6.7 | Publish                  | Separate permission, freshness gate                      | `opportunity.publish`       |
| J6.8 | Suspend or withdraw      | Reason required, audit written                           | `opportunity.lifecycle`     |

## 7. Journey-level failure doctrine

- A failed step must leave the user's data intact and the state unchanged.
- A partial success is never reported as success. If mail fails, registration fails visibly.
- Every refusal names what is missing and what the user can do next.
- No journey depends on an unconfigured subsystem without saying so at the point of use.

## 8. What is missing to make these journeys real

| Gap                                  | Blocks                        | Stage |
| ------------------------------------ | ----------------------------- | ----- |
| Eligibility engine and profile model | J1.6–J1.8, J2.5–J2.6, J4.3    | P10   |
| Organisation invitations             | J2.2, J3.1, J5.3              | P10   |
| Organisation verification workflow   | J2.4, J3.2, J5.2              | P10   |
| Object storage and upload            | J1.9, J3.2, J4.4              | P11   |
| Application workspaces               | J1.10, J2.7, J3.5, J4.5, J5.5 | P11   |
| Notifications and reminders          | All journeys                  | P12   |
| Entitlements and seat limits         | J2.2, J5.3                    | P13   |
