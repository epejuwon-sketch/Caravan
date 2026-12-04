# Opportunity data governance

The opportunity catalogue is the asset the business is built on. This document defines what a
record must contain, where each value came from, how it changes, and what the system refuses to do.
It describes the schema at commit `92a9ccc` (11 migrations, 54 tables) and names every gap.

Status vocabulary: **IMPLEMENTED**, **TESTED**, **VERIFIED**, **PARTIAL**, **PLANNED**.

## 1. Non-negotiable rules

1. **No fabricated opportunities, funders, amounts, deadlines or statistics** — in production, in
   fixtures presented as real, or in documentation.
2. **A discovered opportunity never becomes verified automatically.** Only a named human with the
   `review_opportunity.verify` grant can move a record to `verified`, and only a separate grant can
   publish it.
3. **Every published record has a source URL, an accepted claim and a check date** that the public
   page displays.
4. **An unstated value stays unstated.** The extractor records `not_stated`, `ambiguous` or
   `invalid` rather than guessing.
5. **Nothing is deleted to fix a mistake.** Corrections are new decisions; history is append-only.
6. **A machine may not attest.** A `SystemContext` is refused for `verified` and `published` at the
   database constraint and in the service layer.

## 2. Required field contract

The brief lists the fields every opportunity must eventually support. Each is mapped to the real
column or table. "Derived" means it is computed from stored rows rather than typed in.

| #   | Field                      | Where it lives                                                                                                                                                       | State                                                        |
| --- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| 1   | Unique identifier          | `opportunities.id` (uuid) + `slug` (unique, format-checked)                                                                                                          | IMPLEMENTED                                                  |
| 2   | Opportunity title          | `opportunities.title`                                                                                                                                                | IMPLEMENTED                                                  |
| 3   | Funding organisation       | `funding_providers` (normalised name, unique slug, archive) via `provider_id`                                                                                        | IMPLEMENTED                                                  |
| 4   | Official source URL        | `opportunity_sources.url` per source; `opportunities.information_url` as the canonical link                                                                          | IMPLEMENTED                                                  |
| 5   | Geographic eligibility     | `geographic_scope` enum, `geographic_restrictions` text, plus country and region joins                                                                               | IMPLEMENTED                                                  |
| 6   | Applicant eligibility      | `applicant_types`, `organisation_types`, `business_stages`, `sectors` joins and eligibility criteria rows                                                            | IMPLEMENTED (data model), PARTIAL (no public explanation UI) |
| 7   | Funding amount / structure | `funding_min_minor`, `funding_max_minor`, `fixed_award_minor`, `funding_structure`, `cofunding_required`, `matching_required`                                        | IMPLEMENTED                                                  |
| 8   | Currency                   | `currency_code` (ISO 4217, FK to `currencies`); amount columns require a currency                                                                                    | IMPLEMENTED                                                  |
| 9   | Opening date               | `opens_at` (with `announcement_at`, `programme_start_at`)                                                                                                            | IMPLEMENTED                                                  |
| 10  | Closing date               | `closes_at`, `rolling_deadline`, `deadline_timezone`                                                                                                                 | IMPLEMENTED                                                  |
| 11  | Application requirements   | `application_instructions`, required-document joins, eligibility criteria                                                                                            | IMPLEMENTED                                                  |
| 12  | Required documents         | `opportunity_required_documents` → `document_categories`                                                                                                             | IMPLEMENTED                                                  |
| 13  | Application instructions   | `application_instructions`, `application_url` (scheme-checked)                                                                                                       | IMPLEMENTED                                                  |
| 14  | Source evidence            | `opportunity_evidence` (claim kind, value, excerpt, source) + `evidence_decisions`                                                                                   | IMPLEMENTED                                                  |
| 15  | Last checked date          | `opportunity_sources.last_checked_at` / `last_success_at`, `opportunities.last_source_checked_at`                                                                    | IMPLEMENTED                                                  |
| 16  | Verification status        | `opportunities.status` + `opportunity_verifications` (checklist snapshot, reviewer)                                                                                  | IMPLEMENTED                                                  |
| 17  | Discovery provenance       | `discovery_candidates` (source, run, URL, canonical URL, content hash, extraction method, excerpt) and `discovery_runs`                                              | IMPLEMENTED                                                  |
| 18  | Source reliability         | `opportunity_sources.reliability` enum                                                                                                                               | IMPLEMENTED                                                  |
| 19  | Duplicate detection        | `discovery_candidate_matches` + `duplicate_resolutions` + `opportunities.merged_into_opportunity_id`                                                                 | IMPLEMENTED                                                  |
| 20  | Change history             | `discovery_candidate_changes` (append-only), `opportunity_status_history` (append-only), `audit_events`                                                              | IMPLEMENTED                                                  |
| 21  | Discovery timestamp        | `discovery_candidates.discovered_at`, `discovery_runs.started_at`                                                                                                    | IMPLEMENTED                                                  |
| 22  | Opportunity category       | `opportunity_type` enum (grant, competition, accelerator, fellowship, scholarship, loan, equity, prize, incubator, technical assistance, training, equipment, other) | IMPLEMENTED                                                  |

Money is stored as an exact integer number of minor units plus an ISO 4217 code. No floating point,
no implied currency, no conversion. A fixed award may not coexist with a range (check constraint).

## 3. Lifecycle states

The brief names eight states. The schema has nine opportunity states plus a separate candidate
lifecycle. The mapping is deliberate and is recorded here so no one has to guess.

| Brief state           | Schema representation                                    | Notes                                                                                                   |
| --------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Discovered            | `discovery_candidates.status` (`new`, `duplicate`, …)    | A candidate is not an opportunity. It has provenance but no public existence                            |
| Awaiting verification | `opportunities.status = 'draft'` then `'pending_review'` | `draft` is machine- or reviewer-created but unsubmitted; `pending_review` means submitted for decision  |
| Verified              | `opportunities.status = 'verified'`                      | Requires a reviewer, a stored checklist and accepted claims                                             |
| Partially verified    | **Not represented**                                      | See §6. Item-level state exists inside the stored checklist, but there is no record-level partial state |
| Expired               | `opportunities.status = 'expired'`                       | Also hidden by the public closing-date filter even before the state is applied                          |
| Suspended             | `opportunities.status = 'suspended'`                     | Applied automatically on a material source change                                                       |
| Rejected              | `opportunities.status = 'rejected'`                      | Terminal until a reviewer reopens                                                                       |
| Archived              | `opportunities.status = 'archived'`                      | Excluded from public reads; may carry a merge pointer                                                   |
| —                     | `opportunities.status = 'published'`                     | The only state the public catalogue reads                                                               |
| —                     | `opportunities.status = 'withdrawn'`                     | The funder pulled the programme; added in P08 because the brief requires it                             |

Allowed transitions are declared in `ALLOWED_TRANSITIONS`
(`src/modules/database/repositories/opportunities.ts`). Anything else is refused with `CONFLICT`.
Every transition writes an append-only `opportunity_status_history` row and an `audit_events` row.

## 4. Provenance model

Every fact on a record should be traceable to text a human can read.

```
discovery_source (allow-listed host)
  └─ discovery_run (trigger, status, counts, errors)
      └─ discovery_candidate (url, canonical_url, content_sha256, method, excerpt, extracted JSON)
          ├─ discovery_candidate_changes (append-only field-level diffs)
          ├─ discovery_candidate_matches (duplicate assessment)
          └─ opportunity (draft) ── opportunity_sources ── opportunity_source_checks
                                    └─ opportunity_evidence ── evidence_decisions
                                        └─ opportunity_verifications (checklist snapshot)
```

- **A source is registered by a human**, with a per-source domain allow-list, and is refused outside
  the `admin_console` context. Automated discovery may read a source; it may not add one.
- **A claim is evidence only with quoted text.** Accepting a claim whose excerpt is only a link is
  refused. The reviewer's decision, reason and identity are stored in an append-only table.
- **A successful check and an attempted check are different facts.** `last_attempted_at` moves on
  every attempt; `last_checked_at` and `last_success_at` move only on success. A dead link can
  therefore never make a record look current.
- **Drift is recorded, then classified.** Each changed field is assessed as material or
  presentational. A material change on a published record suspends it and marks the affected claims
  `requires_recheck`.

## 5. Verification model

A record reaches `verified` when:

1. the actor holds `review_opportunity.verify`;
2. all seven checklist items are assessed;
3. every `satisfied` item cites an accepted claim of the right kind belonging to that record;
4. no claim conflict is open;
5. a written reason is recorded.

Three items cannot be waived: funder identity, programme identity and availability. The other four
(funding, eligibility, dates, application) may be waived with a note of at least ten characters,
because real funder pages sometimes omit them. The public page then says "not stated".

Publication is a second decision with its own permission and its own preconditions: a successful
source check within 60 days, no open material change, no open recheck task, and no merge pointer.

## 6. Known gaps

| Gap                                                      | Effect                                                                                              | Owner decision or stage                              |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| No `partially_verified` record state                     | A record is verified or it is not; partial evidence is visible only inside the stored checklist     | Product decision, then a schema change               |
| Funding, eligibility, dates and application are waivable | A verified record can lack a stated amount or deadline; the UI says so, but the catalogue is weaker | Product decision (see `IMPLEMENTATION_STATUS.md` §5) |
| No scheduled recheck                                     | Freshness decays until a person runs the sweep                                                      | P18                                                  |
| No archived copy of the source page                      | Evidence is an excerpt and a hash, not a snapshot; a changed page cannot be diffed later            | P11 (object storage)                                 |
| No public "evidence" panel                               | The public page shows source and last-checked date, not the accepted claim text                     | P09/P19                                              |
| Duplicate matching is bounded per run                    | 1,000 opportunities and 5,000 source URLs per run                                                   | P09 (blocking key)                                   |
| No partner API ingestion                                 | Adapter interface exists; registry empty                                                            | Blocked on a partner agreement                       |
| No AI extraction                                         | Rule-based extraction only, by design                                                               | Advisory stage, never authoritative                  |
| No field-level public change log                         | Status history is public-facing in spirit; field changes are internal                               | P09                                                  |

## 7. Retention and correction

- Opportunities are never hard-deleted through the application. `archived` and merge pointers keep
  history intact.
- Evidence decisions, review decisions, status history and reviewer events are append-only at the
  database level; a correction is a new row.
- Personal data in evidence (a reviewer's note may name a person) is internal-only and is never
  projected to public reads.
- A takedown request is handled by withdrawing the record and archiving its sources, not by deleting
  the audit trail. The audit trail is retained because it is the proof that the platform did not
  invent the listing.

## 8. Prohibited data

Never commit, seed or import:

- an opportunity that does not exist at the named source;
- a funder, amount, deadline or success rate that was not read from a source;
- a testimonial, customer, logo, revenue figure or usage metric that did not happen;
- a real applicant's personal or business documents in a fixture.

Fixtures are synthetic and labelled as such. The seed writes reference vocabularies only.
