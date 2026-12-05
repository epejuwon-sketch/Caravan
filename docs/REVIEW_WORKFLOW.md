# Human verification and review workflow (P08)

This document describes how a discovered record becomes a published opportunity, who is
allowed to make each decision, and what the system refuses to do automatically. It is the
reference for the review area at `/review` and for the two operational scripts.

## 1. The rule that shapes everything

**A machine may discover. Only a named person may verify, and only a person may publish.**

Nothing in this repository lets a discovery run, a scheduled job or an AI extraction move a
record to `verified` or `published`. `transitionOpportunityStatus` rejects those two states
unless the caller supplies `actorType: "user"` and a user id, and the review services require
an `Actor` built from a validated session, plus an active reviewer grant and the specific
permission.

## 2. Lifecycle

```
discovered (candidate) ─┐
                        ├─► draft ─► pending_review ─► verified ─► published ─► expired
                        │             │                    │           │
                        │             │                    │           ├─► suspended (material change)
                        │             │                    │           └─► withdrawn (funder pulls it)
                        └─────────────┴────────────────────┴──────────► rejected
                                                                     └─► archived
```

- `verified` means a reviewer checked a fixed checklist and each item is backed by an
  accepted claim from an accepted source.
- `published` is a separate, separately permissioned decision. It additionally requires the
  last successful source check to be no more than 60 days old, and a **second person**: the
  reviewer whose verification made the record publishable cannot publish it. The refusal is
  `FORBIDDEN` with `reason: SECOND_PERSON_REQUIRED`, and the publication audit event records
  both identities (`actorUserId` for the publisher, `verifiedBy` for the verifier).
- `suspended` removes a published record from the public catalogue while keeping its history;
  it is how a material source change is handled without pretending the record is still true.
- `withdrawn` records that the funder pulled the programme. `published_at` is preserved so the
  record shows that it was once public.
- `expired` is for records whose closing date has passed. A scheduled job may apply it; the
  public catalogue also hides closed records on its own.
- `archived` keeps a record that should not be used again. Archiving a published record keeps
  `published_at`; archiving a draft does not gain one.

Allowed transitions live in `src/modules/database/repositories/opportunities.ts`
(`ALLOWED_TRANSITIONS`). Anything not listed is refused with `CONFLICT`.

## 3. Reviewer grants

Reviewers are ordinary user accounts with an explicit grant. There is **no reviewer role**: the
grant is a row in `reviewers` plus zero or more rows in `reviewer_permissions`. Roles invite
"make me an admin"; grants record exactly what a person may do.

| Permission                    | What it allows                                                    |
| ----------------------------- | ----------------------------------------------------------------- |
| `review_queue.read`           | Open the queue and see records under review                       |
| `review_candidate.inspect`    | Open a candidate, its matches, changes and decisions              |
| `review_candidate.edit`       | Record candidate decisions, close tasks, return a record to draft |
| `review_candidate.assign`     | Assign or release review work                                     |
| `review_evidence.accept`      | Accept evidence and resolve claim conflicts                       |
| `review_evidence.reject`      | Reject evidence                                                   |
| `review_evidence.request`     | Ask for more evidence                                             |
| `review_opportunity.verify`   | Record a verification decision                                    |
| `review_opportunity.publish`  | Publish a verified record                                         |
| `review_opportunity.reject`   | Reject a record                                                   |
| `review_opportunity.withdraw` | Withdraw a published record                                       |
| `review_opportunity.archive`  | Archive a record                                                  |
| `review_source.recheck`       | Record a source check and open recheck work                       |
| `review_duplicate.resolve`    | Confirm or deny a duplicate match                                 |
| `review_audit.read`           | Read the review audit trail                                       |

Default grant on provisioning: everything except `review_opportunity.publish`,
`review_opportunity.withdraw` and `review_audit.read`. Publication is deliberately separate.

### Provisioning (CLI only)

```bash
# requires REVIEWER_PROVISIONING_ENABLED=true
npm run reviewer:provision -- grant --user <uuid> --operator <uuid> --reason "…"
npm run reviewer:provision -- suspend --user <uuid> --operator <uuid> --reason "…"
npm run reviewer:provision -- reactivate --user <uuid> --operator <uuid> --reason "…"
npm run reviewer:provision -- revoke --user <uuid> --operator <uuid> --reason "…"
npm run reviewer:provision -- grant-permission --user <uuid> --operator <uuid> \
  --permission review_opportunity.publish --reason "…"
npm run reviewer:provision -- revoke-permission --user <uuid> --operator <uuid> \
  --permission review_opportunity.publish --reason "…"
npm run reviewer:provision -- list
```

There is no HTTP route for provisioning, by design. The operator must be an active account with
a verified email; the target must be active and not deleted. Every action writes a
`reviewer_events` row and an `audit_events` row.

Suspension and revocation take effect on the next request: the grant is reloaded from the
database every time, so an existing session cannot outlive it.

## 4. Evidence

Evidence is a claim plus the text that supports it. `opportunity_evidence` stores the claim kind,
the value, an excerpt, the source, and a location hint.

- A reviewer accepts or rejects a claim with a written reason. Decisions are rows in
  `evidence_decisions`; the table is append-only at the database level.
- A bare URL is not evidence. Accepting a claim whose excerpt is only a link is refused with
  `BAD_REQUEST`.
- A claim can be accepted only by an eligible reviewer. Rejected claims remain visible; they are
  not deleted.
- Two accepted claims for the same kind with different values raise a `claim_conflicts` row and a
  review task. Verification is blocked while a conflict is open. Resolving it requires a
  resolution code (`accepted_primary`, `accepted_secondary`, `reviewer_corrected`, `dismissed`)
  and a note.

## 5. The verification checklist

Seven items are assessed, always in this order:

| Item                 | Waivable | Claim kinds that satisfy it                                         |
| -------------------- | -------- | ------------------------------------------------------------------- |
| `provider_identity`  | no       | `provider_identity`                                                 |
| `programme_identity` | no       | `programme_purpose`                                                 |
| `funding`            | yes      | `award_amount`                                                      |
| `eligibility`        | yes      | `eligible_countries`, `applicant_category`, `business_registration` |
| `dates`              | yes      | `deadline`, `opening_date`                                          |
| `application`        | yes      | `application_url`                                                   |
| `availability`       | no       | `availability`, or a source check made in the last 60 days          |

All seven items must be assessed. Each is `satisfied`, `not_applicable` or `failed`. A `failed`
item blocks verification. A `not_applicable` item needs a note of at least ten characters and is
refused for the three non-waivable items: a record whose funder, programme or current availability
cannot be established is not verifiable. `satisfied` needs an accepted claim of the right kind
that belongs to the same record; `availability` may instead rest on a successful source check
within `FRESHNESS_OVERDUE_DAYS` plus a note of at least twenty characters.

Waiving `funding`, `eligibility`, `dates` or `application` is allowed because a real funder page
sometimes does not state an amount or a closing date. The public page then says so rather than
inventing a value. Whether those items should be non-waivable is an open product decision (see
`docs/engineering/IMPLEMENTATION_STATUS.md` §5).

The checklist is evaluated in `evaluateChecklist` (`src/modules/review/verification.ts`) and
stored with the verification decision. Unit tests cover every refusal path.

## 6. Publication and freshness

`publishOpportunity` requires:

1. status `verified`;
2. the `review_opportunity.publish` permission;
3. a written reason;
4. a successful source check within `FRESHNESS_OVERDUE_DAYS` (60);
5. no open material change and no open recheck task;
6. the record not merged into another.

Freshness is derived, not stored: `freshnessOf` returns `fresh` (≤30 days), `due` (31–60),
`overdue` (>60), `material_change`, `recheck_due` or `unavailable`. Only `fresh` and `due` are
publishable.

A failed source check moves `last_attempted_at` only. It never moves `last_checked_at`, so a dead
link cannot make a record look current.

## 7. Material changes

`npm run review:sweep -- --material` (or `sweepMaterialChanges`) reads unassessed
`discovery_candidate_changes` rows and classifies the changed fields:

| Changed field                              | Claim affected                            |
| ------------------------------------------ | ----------------------------------------- |
| `deadline*`, `closesAt`, `rollingDeadline` | `deadline`                                |
| `opensAt`                                  | `opening_date`                            |
| `funding*`, `currency`, `award*`           | `award_amount`                            |
| `countries*`, `regions*`                   | `eligible_countries` / `eligible_regions` |
| `applicantTypes*`                          | `applicant_types`                         |
| `applicationUrl*`                          | `application_url`                         |
| `applicationInstructions*`                 | `application_instructions`                |
| `requiredDocuments*`                       | `required_documents`                      |
| `providerName*`                            | `provider_identity`                       |
| `title*`                                   | `programme_purpose`                       |
| anything else                              | material (conservative default)           |

A material change on a published or verified record:

- moves it to `suspended` when published (and to `pending_review` when verified);
- marks the accepted claims for the affected kinds `requires_recheck`;
- opens one `material_change` task per record;
- writes a `discovery_change_assessments` row and an audit event.

A presentational change (`excerpt`, `warnings`, `sourceUpdatedAt`, …) is recorded as
`non_material` and does nothing else. The sweep is idempotent: an assessment row is written once
per change.

## 8. Duplicates

A candidate match is resolved once. `confirmed_duplicate` requires a canonical opportunity and
merges the candidate's draft into it: the draft becomes `archived` with
`merged_into_opportunity_id` set, and the candidate becomes `duplicate`. Nothing is deleted, and a
merged record cannot be published. `not_duplicate`, `related_programme` and `keep_separate` leave
both records alone. Every resolution writes a `duplicate_resolutions` row, updates the match, and
audits.

## 9. Review queue

`/review` lists work by category: `new_candidate`, `draft`, `pending_evidence`, `duplicate`,
`conflict`, `material_change`, `expired`, `withdrawn`, `reverification`, `reconsideration`.
Filters: category, record status, country, source, older-than days, assigned reviewer, free text.

The queue is a read model over existing tables. It is not a new source of truth, and closing a
queue item is always an explicit decision recorded in a decision table.

Closing a task needs one of `review_candidate.edit`, `review_evidence.accept` or
`review_source.recheck`, because a conflict task, a recheck task and a material-change task belong to
different parts of the workflow. Task closure is optimistic: the form carries the task `version`, and
a task that changed since the page loaded returns `CONFLICT` rather than overwriting someone else.

## 10. Recheck sweep

```bash
npm run review:sweep -- --freshness          # open recheck tasks
npm run review:sweep -- --material           # classify changes and demote
npm run review:sweep -- --material --freshness
```

`--freshness` opens a `recheck` task for each accepted source whose last successful check is older
than 60 days, and a `source_unavailable` task for sources marked unreachable. It never withdraws,
expires or publishes anything.

## 11. What this stage does not do

- No notification email when work is waiting. P12.
- No scheduler: the sweeps must be invoked by a cron or a person. P18.
- No reviewer self-service: provisioning is a CLI action. P15.
- No automated decision of any kind. There is no "AI approves" path and none is planned.
