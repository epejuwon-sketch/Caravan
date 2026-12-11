# OLAJI — security intelligence, fraud prevention and incident foundation

OLAJI is CARAVAN's security intelligence layer. It records security-relevant activity, keeps
evidence, raises findings a person reviews, and holds the foundation for incident response.

This document covers **milestone 1 of 8** of the OLAJI programme: the foundation, architecture and
risk-event infrastructure. Later milestones add detection depth, the response workflow, case
management and connected administration. Everything below states what exists today; nothing claims
a capability that is not implemented and tested.

## 1. What OLAJI is, and is not

OLAJI **is**:

- a risk-event record, with a controlled vocabulary, bounded metadata, retention and trust levels;
- an adapter that translates CARAVAN's existing audit trail into that vocabulary;
- a deterministic policy engine that turns evidence into a bounded, explainable decision;
- a findings queue with evidence links, human review and an audit trail;
- a case container for grouping findings under one enquiry;
- an operations dashboard whose every number is a live query.

OLAJI **is not**:

- an autonomous enforcement system. No code path suspends, bans, restricts or deletes an account.
  Suspension remains an identity-module action with its own guard and audit event.
- a verdict engine. A finding says "twelve failed sign-ins in an hour", never "this person is a
  fraudster". The explanation column carries that sentence and the UI repeats it.
- an AI classifier. Evaluation is deterministic. No model scores a person, and no provider is
  called from this module.
- a monitoring product for users' private content. Events carry identifiers, types and small
  metadata — never document contents, message text or credentials.

## 2. Data model

Migration `0015_security_intelligence` adds six tables. `src/server/db/schema/security.ts` is the
source of truth; this section explains intent.

### `security_events` — one immutable observation

| Column                                                | Meaning                                                                |
| ----------------------------------------------------- | ---------------------------------------------------------------------- |
| `event_key`                                           | Caller-supplied unique key. Redelivery is a no-op.                     |
| `schema_version`                                      | Envelope version, currently `1`.                                       |
| `category`, `type`                                    | Closed vocabulary: eleven categories, each with an admitted type list. |
| `occurred_at`, `ingested_at`                          | When it happened; when we stored it.                                   |
| `actor_type`, `actor_user_id`, `actor_integration_id` | Who acted, using the audit trail's actor model.                        |
| `target_type`, `target_id`, `organisation_id`         | What it touched, and whose tenant it belongs to.                       |
| `source_module`                                       | The module that reported it (`audit`, `olaji.risk`, …).                |
| `request_id`, `ip_hash`                               | Correlation id; salted IP hash only, never a raw address.              |
| `trust`                                               | `authoritative`, `derived` or `reported`.                              |
| `metadata`                                            | JSONB, redacted at intake, bounded to 8 KiB by a check constraint.     |
| `retain_until`                                        | Deletion date, derived from the category's retention rule at intake.   |

Constraints worth knowing:

- `event_key` is unique; intake is idempotent by construction.
- `type` and `source_module` must match a lowercase dotted pattern.
- `metadata` is size-bounded in the database, not only in code.
- `retain_until > occurred_at` — an event can never be born expired.

### `security_event_processing` — the queue state

One row per event: `pending` → `processed` or `failed`, with `attempts` (0–100) and a redacted
`last_error` (≤500 chars). An event is never deleted because evaluation failed; it keeps its record
and its error so a retry is possible.

### `security_policies` — versioned policy definitions

`(key, version)` is unique. Rows are written by `ensurePolicyVersions` from the in-code definitions,
so a finding's `policy_key`/`policy_version` always resolves. `may_restrict` defaults to false and
every shipped policy keeps it false.

### `risk_findings` — a statement about observations

| Column                                                                   | Meaning                                                                           |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| `finding_key`                                                            | Unique, derived from rule + subject + window bucket: re-evaluation is idempotent. |
| `signal_type`                                                            | Which rule fired (`repeated_failed_sign_in`, …).                                  |
| `level`, `severity`, `confidence`                                        | Risk level; impact 1–5; certainty 0–100 — deliberately separate.                  |
| `explanation`                                                            | Required, 20–2000 chars, human-readable, always says the signal is not proof.     |
| `subject_user_id` / `subject_organisation_id` / `subject_integration_id` | Who or what it is about.                                                          |
| `policy_key`, `policy_version`, `evaluated_at`                           | Exactly which rule produced it, and when.                                         |
| `review_status`, `reviewed_by_user_id`, `reviewed_at`, `review_note`     | The human decision.                                                               |
| `case_id`                                                                | Optional grouping under one enquiry.                                              |

A check constraint enforces review consistency: `open` has no `reviewed_at`, every other status has
one.

### `risk_finding_evidence` — the link to facts

`(finding_id, event_id)` unique. Deleting an event (retention purge) cascades the link away; the
finding keeps its explanation and its `event_id` becomes null. Evidence is a pointer, never a copy,
so a reviewer always reads the same record the system saw.

### `security_cases` — an enquiry

`reference` (`OLAJI-######`, unique), title, summary, status, severity, opener, assignee, timestamps.
A closure check keeps `closed_at` consistent with `resolved`/`closed`. Only creation is implemented
this milestone; the workflow arrives with the response milestone.

## 3. Event vocabulary

`src/modules/olaji/catalogue.ts` is the allowlist. A category/type pair that is not listed is
rejected at intake, so the dashboard, retention rules and risk rules can rely on the set.

| Category         | Retention | Examples                                                       |
| ---------------- | --------- | -------------------------------------------------------------- |
| `identity`       | 365 days  | `identity.sign_in_failed`, `identity.password_reset_completed` |
| `session`        | 180 days  | `session.sign_in_succeeded`                                    |
| `account`        | 365 days  | `account.member_role_changed`, `account.ownership_transferred` |
| `application`    | 365 days  | `application.status_changed`, `application.review_reopened`    |
| `opportunity`    | 365 days  | `opportunity.published`, `opportunity.withdrawn`               |
| `document`       | 365 days  | `document.uploaded`, `document.deleted`                        |
| `payment`        | 730 days  | `payment.webhook_rejected`, `payment.verified`                 |
| `integration`    | 365 days  | `integration.request_denied`, `integration.action_tampered`    |
| `administration` | 730 days  | `administration.platform_role_changed`                         |
| `ingestion`      | 365 days  | `ingestion.candidate_rejected`, `ingestion.source_verified`    |
| `abuse`          | 180 days  | `abuse.observation_pressure`, `abuse.auriela_rate_limited`     |

Retention is longer where an event may be needed to reconstruct a decision (money, administration)
and shorter where it is most sensitive and least useful once stale (behavioural abuse signals).

## 4. Intake

`recordSecurityEvent(db, input)` in `src/modules/olaji/events.ts`:

1. validates the envelope with Zod;
2. refuses an unknown category/type pair;
3. refuses an occurrence dated more than five minutes ahead, or older than its category's retention
   (backfill is a deliberate migration, not intake);
4. redacts and bounds metadata with the same redactor the audit log uses;
5. derives `retain_until`;
6. inserts the event and its processing row **in one transaction**, idempotently.

`recordSecurityEvents` runs a batch and reports per-event rejections instead of failing the batch.
`insertSecurityEvent` is the same insert against an open transaction, used by evaluation to record a
derived event atomically with the finding it explains.

## 5. Where events come from

CARAVAN already writes one audit trail: who did what, to which record, from which salted IP hash, in
the same transaction as the change. Re-emitting those facts at every call site would create two
records of one action that can disagree, so OLAJI **reads** the trail.

`src/modules/olaji/from-audit.ts` holds `AUDIT_EVENT_MAP`: ~50 audit actions translated into
security types. The sync:

- filters to mapped actions **in SQL** (`inArray` over a code-owned list), so a busy trail is not
  paged through in memory;
- keys each event on the audit row id (`audit:<uuid>`), so a re-run inserts nothing;
- defaults the window to 24 hours, and treats overlap as harmless — a gap would lose evidence;
- marks trust `authoritative` because the source is CARAVAN's own trail. Anything arriving from
  elsewhere must be `reported`.

Adding coverage means adding a line to the map and a type to the catalogue. Both are covered by a
test that refuses a mapping the catalogue does not admit.

## 6. Evaluation

`runRiskEvaluation(db)` in `src/modules/olaji/risk.ts`:

1. registers the in-code policy versions (idempotent upsert by key/version);
2. reads the pending queue, bounded by `limit` (default 200, max 500);
3. groups pending events by (rule, subject);
4. for each group, counts matching events inside the rule's window **from the database** (not from
   the queue), fetches up to 20 evidence rows, and evaluates the policy;
5. below the lowest threshold the policy returns `allow` and nothing is recorded — a quiet account
   never acquires a finding;
6. otherwise, in one transaction: insert the finding (idempotent on `finding_key`), insert its
   evidence links, and record a derived `abuse.observation_pressure` event carrying OLAJI's own
   conclusion;
7. marks the group's events processed. A group that throws marks its events failed with a redacted
   error and the pass continues.

Two rules ship today, both threshold rules over one hour:

| Rule                                        | Signal                                       | Thresholds (low / medium / high) |
| ------------------------------------------- | -------------------------------------------- | -------------------------------- |
| `olaji.auth.failed_sign_in_pressure`        | `identity.sign_in_failed` per user           | 5 / 10 / 20                      |
| `olaji.integration.denied_request_pressure` | `integration.request_denied` per integration | 3 / 10 / 25                      |

Both are _pressure_ signals. A person mistyping a password and a misconfigured API client produce
identical shapes, and the explanation text says so.

## 7. The policy interface

`src/modules/olaji/policy.ts` is a pure module: data in, decision out, no database, no network.

```ts
type PolicyDecision = {
  policyKey: string;
  policyVersion: number;
  matched: boolean;
  outcome: 'allow' | 'monitor' | 'require_verification' | 'escalate' | 'restrict_operation';
  level: RiskLevel;
  severity: number;
  confidence: number;
  requiresHumanReview: boolean;
  reason: string;
};
```

Evaluation order is part of the contract:

1. no threshold reached → `allow`, nothing recorded;
2. the level maps to an outcome (`low` → monitor, `medium` → require verification, `high` →
   escalate, `critical` → restrict), then the policy's ceiling applies;
3. evidence that is only `reported` cannot escalate past monitoring;
4. `restrict_operation` requires **all** of: a policy that grants it, named evidence, and prior
   human review. Without them it downgrades to `escalate`.

No shipped policy grants a restriction, so no path in this build can restrict anyone. The branch is
reachable only by a synthetic policy in the unit tests, which is exactly what those tests pin.

`assertPolicyDefinition` rejects a definition that could not be evaluated predictably: unknown
outcome, non-ascending thresholds, out-of-range severity or confidence, a malformed key, or a
restriction grant without escalation.

## 8. Review, cases and access

- `reviewFinding` requires `platform.security.manage`, a note of at least 10 characters, and records
  who decided, when, and what they concluded. A closed finding refuses to be overwritten.
- `openCase` requires the same permission, links findings to the case and writes
  `security.case.opened`. It changes nothing about the subject's access.
- Authorisation is enforced **inside** the services (`src/modules/olaji/access.ts`), not only in the
  page or the action, so a future API route cannot skip it.
- `platform.security.read` and `platform.security.manage` are granted to platform `owner` and
  `admin`. Reviewers and members have neither.

## 9. Retention and purge

`retain_until` is fixed at intake. `runMaintenance` (`npm run maintenance:run`) gains a
`security.events_purged` step that deletes events past that date in bounded batches, cascading to
their processing rows and evidence links. The dashboard reports what is due; it never deletes.

## 10. Surfaces

| Route                           | Purpose                                                                              |
| ------------------------------- | ------------------------------------------------------------------------------------ |
| `/admin/security`               | Overview: counts, intake/evaluation control, findings, activity, failures, retention |
| `/admin/security/findings/[id]` | One finding: explanation, policy, evidence, review, case                             |
| `/admin/security/cases`         | Cases with status counts                                                             |

Every figure is a live query. Empty states say what an empty result means; there are no sample
numbers, sparklines or security scores. Labels come from `src/modules/olaji/labels.ts`, so no raw
enum key reaches the page.

## 11. What this milestone does not include

- No automated response: nothing suspends, restricts or notifies a subject.
- No AURIELA involvement in security decisions, and no AI scoring of people.
- No case workflow beyond creation (triage, assignment, closure arrive later).
- No anomaly detection, no baselining, no behavioural profiling.
- No outbound alerting (email, Slack, webhook); there is no sender in CARAVAN yet.
- No per-organisation security console for organisation admins.

## 12. Verification

- `tests/unit/olaji-events.test.ts` — vocabulary, envelope validation, metadata redaction and bounds,
  instruction-shaped metadata staying inert.
- `tests/unit/olaji-policy.test.ts` — definition validation, threshold mapping, ceilings, trust cap,
  the three restriction gates, and "no shipped policy may restrict".
- `tests/unit/olaji-labels.test.ts` — every enum has words, never a raw key.
- `tests/integration/olaji.test.ts` — intake idempotency and rollback, rejection paths, audit
  translation and re-sync, evaluation and evidence, subject separation, failure recovery, retention
  purge and cascade, permission refusals, review and case flows, dashboard reads, tenant scoping.
