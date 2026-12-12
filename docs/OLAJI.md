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

`reference` (`OLAJI-######`, unique), title, summary, status, severity, opener, assignee, timestamps,
`resolution`. Checks keep the row internally consistent: `closed_at` is set exactly for
`resolved`/`closed`; a closing status must carry a `resolution` of 10–4000 characters; an assignee
and `assigned_at` are set or cleared together. Opening a case takes its severity from the highest
level among the findings attached to it.

### `security_case_activity` — the investigation timeline

One append-only row per move: `opened`, `note`, `status_change`, `assignment`, `severity_change`,
`finding_linked`, `finding_unlinked`, `resolution`. A `status_change` or `resolution` row carries
`from_status`/`to_status`; a check enforces that pairing, and another bounds the free-text note and
the `metadata` blob. Rows are never updated or deleted except by deleting the case itself.

The timeline exists because a case is only defensible if the record shows who moved it, when, from
what, to what and why. It is written in the same transaction as the change it describes, so the two
cannot diverge.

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
- `openCase` requires the same permission, links findings to the case, records an `opened` activity
  row and writes `security.case.opened`. It changes nothing about the subject's access.
- Authorisation is enforced **inside** the services (`src/modules/olaji/access.ts`), not only in the
  page or the action, so a future API route cannot skip it.
- `platform.security.read` and `platform.security.manage` are granted to platform `owner` and
  `admin`. Reviewers and members have neither.

## 8a. The investigation workflow

`src/modules/olaji/case-workflow.ts` owns every move a case can make. The transitions are a table,
not an if-chain:

| From            | To                                   |
| --------------- | ------------------------------------ |
| `open`          | `triaged`, `investigating`, `closed` |
| `triaged`       | `investigating`, `closed`            |
| `investigating` | `resolved`, `closed`                 |
| `resolved`      | `closed`, `investigating`            |
| `closed`        | `investigating`                      |

Every move needs a reason of at least 10 characters. Resolving or closing stores it as the case
`resolution`; reopening clears `closed_at` and `resolution` but leaves the earlier decision on the
timeline, because the case is no longer decided and the record of the first conclusion still
matters.

- `assignCase` accepts only an active user who holds `platform.security.read`; assigning work to
  someone who cannot open the case is refused rather than silently granted.
- `updateCaseSeverity` records the previous and new level in the activity metadata.
- `attachFindingToCase` raises the case to a more serious finding and never lowers it;
  `detachFindingFromCase` requires a written reason.
- `addCaseNote` stores the text on the timeline only. The audit event records that a note exists
  and how long it is, never its content.
- Every path writes exactly one activity row and one audit event (`security.case.*`) naming the
  actor and the previous and new state.
- `assertSecurityManage` runs inside each service, so a member who obtains a case id cannot move it
  by calling the action directly. Tests assert the refusal, not just the happy path.

Nothing in the workflow restricts a subject, notifies them, or decides that anything improper
happened. Closing a case records a conclusion; acting on it remains an identity-module operation
with its own permission and audit.

## 9. Retention and purge

`retain_until` is fixed at intake. `runMaintenance` (`npm run maintenance:run`) gains a
`security.events_purged` step that deletes events past that date in bounded batches, cascading to
their processing rows and evidence links. The dashboard reports what is due; it never deletes.

## 10. Surfaces

| Route                                 | Purpose                                                                                                            |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `/admin/security`                     | Overview: counts, intake/evaluation control, findings, activity, failures, retention                               |
| `/admin/security/findings/[id]`       | One finding: explanation, policy, evidence, review, case                                                           |
| `/admin/security/cases`               | Queue with status filters, assignee and an unassigned count                                                        |
| `/admin/security/cases/[id]`          | One case: findings, status, assignment, severity, notes and the full timeline                                      |
| `/admin/security/alerts`              | Alert queue with state, priority, category, owner and time filters and live counts                                 |
| `/admin/security/alerts/[id]`         | One alert: routing decision, delivery history, decisions, forms and the timeline                                   |
| `/admin/security/intelligence`        | Report: findings and conclusions, daily volume, rule quality, baseline coverage, related findings, pipeline health |
| `/admin/security/intelligence/export` | The same report as CSV, authorised per request and written to the audit trail                                      |
| `/admin/security/rules`               | Rule registry: every shipped rule with its version, evidence requirement, thresholds, state and change history     |

Every figure is a live query. Empty states say what an empty result means; there are no sample
numbers, sparklines or security scores. Labels come from `src/modules/olaji/labels.ts`, so no raw
enum key reaches the page.

## 11. What this milestone does not include

- No automated response: nothing suspends, restricts or notifies a subject.
- No AURIELA involvement in security decisions, and no AI scoring of people.
- No automated response and no evidence-request workflow with the subject.
- No cross-case linking, no bulk case actions and no SLA timers.
- No behavioural profiling beyond counting a subject's own stored events. There is no model, no
  feature vector and no cross-subject comparison: a baseline is this subject's own history, and
  nothing else.
- No outbound channel beyond in-app notifications; there is no email, SMS, push or webhook sender
  in CARAVAN, and no on-call paging.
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
- `tests/unit/olaji-detection.test.ts` — the translation table may only name actions the
  application emits, rules may only watch admitted types in their own category, every shipped
  policy is used and none may restrict, and the transition table never allows a jump or a no-op.
- `tests/integration/olaji-investigation.test.ts` — the new audit actions translate with actor and
  organisation intact; recovery, document, organisation and integration rules count per subject;
  a second pass creates nothing; the case walks from open to closed and back; a member is refused;
  notes never reach the audit trail.
- `tests/e2e/olaji.spec.ts` — staff work a case from finding to closure in the browser, filter the
  queue, and use the case page at phone width without horizontal overflow.
- `tests/unit/olaji-alerting.test.ts` — the routing policy never lets confidence raise a priority,
  caps low-confidence findings at normal, floors every step-down, explains itself, and the
  escalation clock is idempotent; the transition table has no no-op, no jump out of suppression.
- `tests/integration/olaji-alerting.test.ts` — one alert per finding; delivery reaches staff who
  can read security and never the subject; a second delivery attempt duplicates nothing; a
  delivery failure is recorded and retried; the attempt bound stops retries; acknowledge, assign,
  escalate, resolve, reopen and suppress follow the state machine and require reasons; duplicate
  acknowledgement is refused; only staff can be assigned; every action needs the write permission;
  notes stay out of notification text; a case links its alerts; evaluation raises the alert in the
  finding's transaction; counts are live; maintenance delivers, escalates and purges; and a
  deliberately broken step does not stop the rest of the run.
- `tests/e2e/olaji-alerts.spec.ts` — a reviewer takes an alert from raised to resolved in the
  browser, filters the queue by state, follows a finding to its alert, and uses the queue at phone
  width without horizontal overflow.
- `tests/unit/olaji-baselines.test.ts` — a thin sample never becomes a baseline, an inactive
  subject has no pattern rather than a zero one, the band never falls below the busiest window
  seen, the same counts always produce the same numbers, and the window boundaries never overlap
  the observation.
- `tests/unit/olaji-coordination.test.ts` — a group needs two different rules and one subject, and
  never joins two organisations, an organisation with a platform-level finding, or an integration
  client with an organisation.
- `tests/integration/olaji-anomalies.test.ts` — a quiet account that bursts is reported; a new
  account, or one whose burst is inside its own range, is not; a second pass records nothing; a
  covered behaviour defers to the absolute rule; a paused rule raises nothing and the pause is
  audited with its reason; an unknown rule key and a missing reason are refused; one reviewer
  reopening one application is noticed while scattered reopenings are not; a conclusion sets the
  review state, a closed decision is not overwritten, and "needs investigation" keeps the finding
  open; the report counts only stored rows, suppresses a single-finding cohort and reports zero on
  an empty platform.
- `tests/e2e/olaji-baselines.spec.ts` — the registry is closed to members, a baseline finding is
  raised from seeded history and reviewed as benign in the browser, and an operator pauses a rule
  with a written reason that then appears on the rule and its history.

## 13. Operational alerting, escalation and response coordination

Milestone 3 turns findings into work that somebody is accountable for. An **alert** is the record
that a finding was routed to named staff, and it owns its own lifecycle: creation, delivery,
acknowledgement, escalation, resolution and suppression. The finding is never mutated by any of
this, and no alert action touches the subject of an investigation.

### `security_alerts` — one routable decision

| Column group | Contents                                                                                                                            |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| Identity     | `reference` (`ALERT-000123`, unique), `finding_id` (unique — one alert per finding)                                                 |
| Snapshot     | `signal_type`, `category`, `level`, `severity`, `confidence`, taken when the alert is made                                          |
| Routing      | `priority`, `routing_policy_key`, `routing_policy_version`, `routing_explanation`                                                   |
| Delivery     | `state`, `delivery_attempts`, `delivered_at`, `recipient_count`, `last_delivery_error`                                              |
| Ownership    | `assigned_to_user_id`                                                                                                               |
| Decisions    | `acknowledged_by_user_id`, `acknowledged_at`, `escalated_at`, `escalation_count`, `resolved_at`, `resolution`, `suppression_reason` |
| Linkage      | `case_id` (set by opening a case or by hand)                                                                                        |

The alert stores its own copy of level, severity and confidence so it still reads correctly after
the finding is reviewed or its evidence is purged. `security_alert_activity` is the timeline:
`created`, `delivered`, `delivery_failed`, `acknowledged`, `assigned`, `escalated`, `resolved`,
`reopened`, `suppressed`, `case_linked`, `note`. Entries are append-only.

### Routing policy

`src/modules/olaji/alert-routing.ts`, version 1. Base priority comes from the finding level
(informational/low → low, medium → normal, high → high, critical → urgent), then:

1. **Confidence can only cap.** Below 40%, no alert is more urgent than `normal`. Confidence never
   raises a priority, so a 100%-sure informational finding stays quiet.
2. **An open case steps priority down one level.** Somebody is already looking.
3. **An earlier acknowledged alert for the same finding steps down one level.** The floor is `low`.

Every step appends a sentence, and the concatenated sentences are the stored explanation. There is
no separate narrative that could drift from the rule. The policy key and version are stored with
each alert, so a later threshold change ships as version 2 and old alerts keep the sentence that
justified them.

### Delivery: in-app first, claimed, bounded

`deliverAlert` runs in one transaction: it reads the alert, promotes a stray `pending` row to
`ready`, then **claims** the alert with a conditional update (`state in (ready, delivery_failed)`
and `delivery_attempts < 5`) that increments the attempt counter. Two workers cannot both claim the
same row; the second update matches nothing and returns `skipped`. After the claim it resolves
recipients, writes one `in_app` notification per recipient, and sets `delivered`.

Recipients are active platform `owner`/`admin` users, ordered by address, capped at 25, and the
**subject of the finding is always excluded**, even when they hold the permission. If nobody
qualifies, the alert becomes `delivery_failed` with a written reason; the next pass retries, up to
the attempt bound. `deliverReadyAlerts` is bounded, and one failing alert does not stop the batch.

In-app delivery is unconditional and is written in this transaction. Outbound channels are planned
as `security_deliveries` rows in the same transaction and sent by the delivery pipeline described in
§15; nothing here claims an external message was sent, and a channel that has not passed a test
contributes a skip reason rather than a message.

### Escalation

Escalation is time-based, not repetition-based. A delivered or acknowledged alert whose window has
passed escalates **once**: urgent 30 minutes, high 2 hours, normal 24 hours, low 72 hours. The
automatic path increments `escalation_count`, raises priority one level, records the window that
expired, notifies the owner (if any) and writes an audit event. The count bound makes a repeated
maintenance pass a no-op. A reviewer can also escalate by hand with a written reason at any point
after delivery.

### State machine

```
pending → ready → delivered → acknowledged → resolved
   │        │          │            │
   │        │          └→ escalated ┘
   │        └→ delivery_failed → ready (retry) | suppressed
   └→ suppressed                      resolved → acknowledged (reopen)
```

`ALERT_TRANSITIONS` is the only definition; `canAlertTransition` refuses every move it does not
list, including no-ops. Suppression is only possible before delivery and is terminal. Resolution
requires a written reason and an acknowledgement first: an alert cannot be resolved by someone who
never recorded seeing it.

### Permissions and confidentiality

Every read requires `platform.security.read`; every write requires `platform.security.write`
(`assertSecurityManage`). The action layer also rate-limits alert writes on the same budget as case
writes. Alerts can only be assigned to active users who hold the security read permission.

Notes, resolutions and routing explanations are visible to platform security staff only. They are
never included in the notification body, which carries only the reference, level, severity,
confidence and a pointer to the alert. Nothing in this module suspends, restricts or notifies the
subject.

### Maintenance

`runMaintenance` gains three steps: `security.alerts_delivered` (retries claimable alerts),
`security.alerts_escalated` (bounded, dry-run aware) and `security.alerts_purged` (suppressed
alerts older than a year). Each step now runs in isolation: a step that throws is recorded as
`failed` with its error, and the remaining steps still run, so one broken cleanup cannot stop
retention for everything else.

### Limits

- One alert per finding. A new finding is a new alert; there is no re-alerting or digesting.
- One escalation per alert, and no acknowledgement SLA beyond the escalation window.
- No bulk operations on alerts.
- No AI involvement in routing or escalation.

## 14. Behavioural baselines, sequences and rule governance

Milestone 4 makes detection depend on the subject rather than only on a fixed number.

### A baseline is the subject's own history

`src/modules/olaji/baselines.ts` reads `security_events` for one subject, one category and one set
of types, splits the baseline window into whole windows, and counts events per window. The
observation window ends exactly where the baseline begins, so no event is counted twice.

`summariseBaseline` refuses to describe a pattern it cannot support:

| Status                | Meaning                                                              |
| --------------------- | -------------------------------------------------------------------- |
| `insufficient_sample` | Fewer than 14 windows or fewer than 10 events. No finding is raised. |
| `no_activity`         | Enough windows, but the subject has never produced the event.        |
| `ready`               | Mean, median, standard deviation, busiest window and a band.         |

The ordinary band is `max(median, mean + 2σ, busiest window)`. The busiest window is part of it
deliberately: a subject whose activity arrives in regular spikes has a small mean and a wide spread,
so a mean-plus-sigma bound would sit below their normal peak and flag them for doing exactly what
they always do. A finding therefore needs a window that clears the subject's busiest recorded window
by `ratioFloor` (1.5×). That is conservative on purpose, and it is why every baseline rule names the
absolute rules that already cover the same behaviour (`coveredBy`): when one of those has a finding
for the subject in the same window, the baseline pass records nothing rather than saying it twice.

### Rules that compare, and rules that count

`src/modules/olaji/anomalies.ts` holds nine baseline rules and one sequence rule. Each names its
event types, its window, its thresholds and a `describe` that states the count and the subject's own
ordinary level — never an intention. The explanation a reviewer reads is generated from the
observation, for example:

> 6 failed sign-in events in an hour. Ordinary activity for this subject sits at or below 1 in the
> same window over the previous 28 days, and this is 6.0× that level.

`repeated_review_reopen` is a sequence rule: one reviewer reopening the same application three times
in a week. It counts distinct targets, so reopening three different applications is not the same
behaviour.

### What a baseline can and cannot do

- It can only see stored events. It cannot see a user's documents, messages or credentials.
- It never compares one person with another. There is no population baseline, no ranking and no
  score that travels between accounts.
- It raises a finding, never a restriction. The outcome vocabulary still grants nothing.
- It is deterministic: the same events, the same window and the same rule produce the same finding
  key, so a repeated pass inserts nothing.

### Reviewer conclusions

`recordFindingOutcome` stores the reviewer's conclusion next to the workflow state it implies
(`confirmed_violation` → `confirmed`; `benign`, `duplicate` and `insufficient_evidence` →
`dismissed`; `needs_investigation` → `in_review`). A database check
(`risk_findings_outcome_consistency`) ties the two columns together, so no code path can record a
conclusion that disagrees with the state. A closed decision is not overwritten: recording a
different conclusion afterwards is refused as a conflict, and the original stays with its note and
its audit event. The conclusion never feeds back into detection — the rule that raised the finding
keeps running exactly as shipped.

### Rule governance

`security_rule_settings` holds the one runtime change the platform allows: pausing or resuming a
rule. A rule is identified by its **policy key** (`olaji.baseline.auth_failure_spike`), not by its
signal type, because the policy key is what the finding records and what version history attaches
to. `setRuleState` requires `platform.security.write`, a reason of at least 10 characters, and a key
the registry actually ships; it writes the setting and an audit event in one transaction. Thresholds
and windows cannot be edited at runtime at all — they ship with the release, and a change to them is
a code change with a policy version.

`listRuleRegistry` merges the code registry (rules, versions, thresholds, evidence requirement) with
stored settings, so `/admin/security/rules` shows what the build can run and what an operator has
paused, with the reason and the person. A paused rule is stated on the report too: a quiet period
because nobody paused anything reads differently from a quiet period because three rules are off.

### Reporting

`src/modules/olaji/intelligence.ts` answers the questions a security lead actually asks, from stored
rows only:

- how many findings were raised, how many a person has read, and what they concluded;
- findings and events per UTC day, with empty days reported as zero rather than omitted;
- **rule quality** — findings per rule, how many were reviewed, and what share were benign or
  duplicate. A rule that is mostly dismissed is a rule worth pausing, and the report says so;
- baseline coverage — how many subjects have enough history for each baseline rule to say anything;
- alert timings, delivery failures and case throughput;
- pipeline health — events waiting, events that failed evaluation, and the oldest one still queued.

Conclusions are only broken down per rule once a rule has at least `MIN_AGGREGATE_COHORT` (5)
reviewed findings. A single reviewed finding is withheld, so the report cannot be read backwards to
one case. The CSV export carries the same aggregates, never a subject identifier, and is written to
the audit trail as `security.intelligence.exported`.

### Coordination

`groupFindings` links findings that share a subject the platform actually records — one organisation
or one integration client — and requires findings from at least two different rules. A repetition of
one rule is not a group, and a group never crosses a tenant boundary. On a finding page, the same
idea is shown as _related findings_: other findings that share an organisation, integration client
or account in the last 30 days, each with the reference that links them. Grouping is a reading aid.
It never merges findings, changes access or raises an alert on its own.

### Limits

- Baselines are per subject, per rule, per window. There is no multi-tenant or cohort baseline.
- No seasonality, no weekday adjustment, no trend fitting: the band is mean, spread and the busiest
  window.
- No automatic tuning. A noisy rule is paused by a person with a written reason, not by the system.
- A sequence rule needs one stored target identifier; where an event carries none, the rule cannot
  group it and does not guess.
- No peer comparison, no risk score that follows a person between rules.

## 15. Outbound notification channels, delivery and on-call

Milestone 5 gives an alert a way to reach somebody who is not looking at CARAVAN, without any
surface ever claiming more than a provider confirmed. Five channels exist; three are implemented.

| Channel  | Provider                | Status in this build                                      |
| -------- | ----------------------- | --------------------------------------------------------- |
| `in_app` | CARAVAN itself          | Always on. Written in the delivery transaction.           |
| `email`  | Resend                  | Implemented, env-configured, verified by a test delivery. |
| `sms`    | Africa's Talking        | Implemented, env-configured, verified by a test delivery. |
| `pager`  | PagerDuty Events API v2 | Implemented, env-configured, verified by a test delivery. |
| `push`   | none                    | **Not implemented.** Reported as such; nothing is sent.   |

### Data model

| Table                        | Holds                                                                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `security_channels`          | One row per channel: on/off, provider name, sender identity, written reason, last verification, last delivery outcome. **No credentials.** |
| `security_destinations`      | One row per person per channel: the address/number/routing key, when it was confirmed, and a hashed, expiring confirmation code.           |
| `security_deliveries`        | One row per alert × channel × generation × recipient. State, attempts, next attempt, provider message id, error, receipt timestamps.       |
| `security_delivery_receipts` | Provider callbacks that passed signature verification. Unique on (channel, provider event id).                                             |
| `security_on_call_entries`   | The roster: person, channel, position (1 contacted first), active flag.                                                                    |

Credentials live in the environment only. `security_channels` stores which provider to use and who
changed it, never a key — a database dump cannot be turned into a working sender.

### Six statuses, because "on" hides three different situations

`resolveChannel` combines the code registry, the environment and the stored row into exactly one
status, and it is the only thing a screen may report:

| Status                    | Means                                                                    | Usable |
| ------------------------- | ------------------------------------------------------------------------ | ------ |
| `not_implemented`         | This build has no adapter for the channel (`push`).                      | no     |
| `not_configured`          | No provider, or missing credentials, or a stored provider the env lacks. | no     |
| `disabled`                | An operator has it off, or it was never switched on.                     | no     |
| `configured_unverified`   | Switched on, provider present, **no accepted test delivery yet**.        | no     |
| `verified`                | A test delivery was accepted by the provider.                            | yes    |
| `temporarily_unavailable` | Verified before, but the most recent attempt failed.                     | no     |

Only `verified` sends. A saved setting never counts as connected, and a changed provider or sender
identity clears verification, because a test that passed against one configuration proves nothing
about another.

### Channel policy

`SECURITY_CHANNEL_POLICY` in `alert-routing.ts`, version 1, stored conceptually with the alert like
the routing policy:

- `low`, `normal` → `in_app`
- `high` → `in_app`, `email`
- `urgent` → `in_app`, `email`, `sms`, `pager`
- Quiet hours 22:00–06:00 Africa/Lagos defer non-urgent external messages to the boundary minute.
  Deferred, never dropped. Urgent and `in_app` are never deferred.
- At most four channels per alert.

### The pipeline

`planAlertDeliveries` runs inside the transaction that marks an alert delivered, so an alert cannot
be `delivered` with no record of what it tried to send. Rows are unique on
`alert:<id>:<channel>:<generation>:<recipient>`, so a second pass creates nothing.

`sendDueDeliveries` (maintenance step `security.deliveries_sent`, or a manual run):

1. Selects due rows: `queued`/`failed`, `attempts < 5`, `next_attempt_at` reached.
2. Re-checks the channel. Not `verified` → the row becomes `skipped` with the status reason. No
   message is fabricated.
3. **Claims** with a conditional `UPDATE … WHERE state IN (queued, failed) AND attempts < 5`. Two
   workers cannot both send a row.
4. Sends with a 10-second adapter timeout. A thrown adapter is treated as a retryable failure.
5. Accepted → `accepted` + provider message id. Retryable failure → `failed` with the next attempt
   at 1, 5, 20 then 60 minutes. Non-retryable or fifth attempt → `dead`.
6. Writes the channel's last attempt and error, and an audit event on acceptance and on death.

`recoverStaleClaims` returns a `claimed` row whose worker vanished after five minutes to `queued`,
or to `dead` when its budget is spent. That is what makes an interrupted process recoverable
without a second scheduler.

Acknowledging, resolving or suppressing an alert **cancels** its pending messages in the same
transaction: somebody is looking, so a second person should not be woken.

### Receipts: the only path to `delivered`

`POST /api/webhooks/security-delivery/<channel>` verifies the signature over the raw body before
anything is stored.

- **Resend** signs through Svix: `svix-id.svix-timestamp.body`, HMAC-SHA256 with the base64 secret,
  five-minute window. A captured request cannot be replayed later.
- **PagerDuty** signs `v1=<hex>` over the raw body. There is no timestamp, so replay protection is
  the provider event id.
- **Africa's Talking** offers no signature, so its callbacks are not accepted at all. A branch that
  trusts an unsigned body would let anyone forge "delivered".

A receipt is stored even when it matches no delivery (`unmatched`), and a duplicate event id is
`duplicate` and changes nothing. `delivered` means what the provider says it means: for email, the
receiving server accepted the message; for a pager, the incident exists. Neither is a person having
read anything, and no screen says otherwise.

### Destinations must be proven

A destination is inert until its owner confirms it. `requestDestinationCode` saves the normalised
value (email lower-cased; SMS must be international form; a paging routing key), issues a six-digit
code, stores only an HMAC of it with the deployment pepper, and sends the code to that destination.
The code expires in 15 minutes, allows five attempts, and is never returned to the browser. Replacing
the value clears verification.

The confirmation message is the **only** message that may go to an unverified destination, and it
exists precisely so a person can prove control of it. A test delivery is sent only to the caller's
own confirmed destination — the destination is chosen server-side, so the form cannot be pointed at
somebody else.

### On-call and escalation

An escalation (automatic or manual) plans **generation 2** rows for the roster instead of the whole
staff list: position 1 first, up to the generation number. Only an active `owner`/`admin` with a
confirmed destination on that channel can be placed on the roster, so the roster never widens who
can read security records. An empty roster means an escalation still moves the alert and notifies
the assignee in-app, and no external message is invented.

### What a message may contain

`channels/messages.ts` takes no finding, no evidence, no note and no subject — only the alert
reference, priority, level, category, raised time and a link. A private note, an IP address or the
identity of the person under investigation therefore cannot leak into an email or an SMS, even by
accident. The link grants nothing: it requires a session and the security read permission, so a
forwarded message hands over no access.

### Permissions

Reads and writes stay on `platform.security.read` / `platform.security.write`. Every configuration
change needs a written reason (10–500 characters) and is audited with the actor, the previous state
and whether verification was cleared. Thresholds, quiet hours, retry policy and the channel plan
ship with a release: an operator can switch a channel on or off and choose an implemented provider,
and that is all.

### Environment

| Variable                                                                                                        | Purpose                             |
| --------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `SECURITY_NOTIFY_EMAIL_PROVIDER`, `RESEND_API_KEY`, `SECURITY_NOTIFY_EMAIL_FROM`                                | Email provider and credentials      |
| `SECURITY_NOTIFY_SMS_PROVIDER`, `AFRICASTALKING_API_KEY`, `AFRICASTALKING_USERNAME`, `AFRICASTALKING_SENDER_ID` | SMS provider and credentials        |
| `SECURITY_NOTIFY_PAGER_PROVIDER`, `PAGERDUTY_ROUTING_KEY`                                                       | Paging provider and credentials     |
| `RESEND_WEBHOOK_SECRET`, `PAGERDUTY_WEBHOOK_SECRET`                                                             | Receipt signature secrets           |
| `SECURITY_NOTIFY_CODE_SECRET` (falls back to `IP_HASH_SALT`)                                                    | Pepper for confirmation-code hashes |

`SECURITY_NOTIFY_*_PROVIDER=stub` runs the whole pipeline against an in-process stub that sends
nothing. It is refused when `NODE_ENV=production`, so a production deployment cannot silently
"deliver" to nowhere.

### Maintenance

Three new steps, each isolated and dry-run aware:

- `security.deliveries_sent` — sends due messages.
- `security.deliveries_recovered` — requeues or kills stale claims.
- `security.deliveries_purged` — removes delivered/dead/cancelled/skipped rows older than 180 days.
  The alert, its activity and its audit trail survive; the message body was never stored anyway.

### Surfaces

- `/admin/security/channels` — status per channel, settings with a reason, test delivery, own
  destinations, recent outbound messages.
- `/admin/security/on-call` — roster, add/move/remove, unresolved escalations.
- `/admin/security/alerts/[id]` — an "Outbound messages" table beside the in-app delivery history.

### Limits

- Three providers. A fourth is a new adapter behind the same contract, not a configuration value.
- Web Push is not implemented and is reported as such.
- No SMS/email inbound replies, no two-way acknowledgement by reply, no paging escalation policies
  inside PagerDuty.
- No per-recipient preferences beyond the channel itself; the roster is the only routing choice.
- No delivery of documents or attachments.

## 16. Controlled security response, containment governance and recovery

A response is the only way a finding becomes an action on a real record. It is proposed by one
person, approved by another, executed against exactly one identified target, and — where the action
is reversible — held inside a bounded containment window that ends in either a verified restore or a
recovery task for a human.

### The allowlist

`RESPONSE_ACTIONS` in `src/modules/olaji/response/catalogue.ts` is the whole of what OLAJI may
propose. Each entry names the target type, the permissions an executor needs, how many independent
approvers are required, whether the result can be undone, and whether the maintenance runner may
perform it.

| Action                          | Target                    | Approvers | Reversible          | Executed by                                  |
| ------------------------------- | ------------------------- | --------- | ------------------- | -------------------------------------------- |
| `session_revoke`                | one session               | 1         | no                  | runner or operator                           |
| `session_revoke_all`            | one account's sessions    | 2         | no                  | operator                                     |
| `integration_token_revoke`      | one token                 | 1         | no                  | operator with `platform.integrations.manage` |
| `integration_principal_suspend` | one integration principal | 2         | yes, 5–1440 minutes | operator with `platform.integrations.manage` |

Not available, and not planned as part of a response: account suspension or banning, organisation
deletion, membership changes, billing or payment changes, publishing or withdrawing an opportunity,
and deleting documents, applications or cases. Those belong to their own authorised workflows, and a
security response must not become a second, quieter path into them.

### Lifecycle

```
draft → submitted → approved → executing → completed → reversed
                 ↘ rejected     ↘ expired   ↘ failed
```

- A **draft** is inert. The target is read when the draft is created, but nothing is frozen.
- **Submission** re-reads the target, refreshes the observed state, computes the payload digest and
  opens a 24-hour approval window. The action and target are immutable from this point.
- **Approval** records one decision per person, bound to the digest they saw. A rejection is final.
  The requester can never decide their own proposal.
- **Execution** claims the proposal with a conditional update, re-checks the approvals, re-reads the
  target, calls the module service that owns the record, re-reads it again, and records what it
  observed. A changed target, a lost claim, an unreadable target or a missing permission stops it.
- **Recovery** applies only to reversible actions. At the deadline the target is either already back
  in service, still exactly as the response left it, or changed by somebody else. OLAJI restores the
  second case, and opens a recovery task for the third rather than undoing another administrator's
  decision.

### Why the digest exists

`computePayloadHash` covers the action, the target type and id, the subject account and the observed
target state. Storing a digest rather than only the fields means an approval is a statement about a
specific set of facts: if a proposal is re-pointed, re-scoped or has its expected state edited
afterwards, its own digest stops matching, no approval counts toward the threshold, and execution
refuses. The console shows the digest and whether it still matches.

### Permissions

| Permission                                                     | Owner | Admin | Reviewer | Member |
| -------------------------------------------------------------- | ----- | ----- | -------- | ------ |
| `platform.security.read`                                       | yes   | yes   | yes      | no     |
| `platform.security.manage` (propose, submit, execute, restore) | yes   | yes   | no       | no     |
| `platform.security.approve` (decide)                           | yes   | yes   | no       | no     |

Approval is a separate permission so a deployment can grant review authority without granting the
ability to run anything. Execution additionally requires the underlying module's permission
(`platform.integrations.manage` for integration targets) and never inherits it from approval. An
owner account can only be addressed by an owner.

### Maintenance

Two new steps, each bounded, isolated and dry-run aware:

- `security.responses_processed` — expires lapsed approvals, recovers interrupted executions,
  executes approved actions the runner is allowed to take, and settles containment deadlines.
- `security.responses_containment_checked` — reports containment windows that have passed without a
  restoration task. The runner cannot resume a principal itself, and the step says so by counting
  rather than by claiming a restore.

### Surfaces

- `/admin/security/responses` — proposal queue with status filters, the action catalogue with its
  costs, open recovery tasks, and a direct proposal form for targets that a finding page does not
  offer.
- `/admin/security/responses/[id]` — scope, the justification, the consequences of the action, the
  approval history with reasons, the payload digest and whether it matches, execution and containment
  state, the recovery task, the full timeline, and the controls that the current status and the
  viewer's permissions allow.
- `/admin/security/findings/[id]` — a "Security response" section offering only the targets that
  belong to that finding's own subject.

### Limits

- Four actions, three of which end access permanently. There is no "undo" for a revoked session or
  token, and the copy says so before anyone approves.
- No automatic restoration, because the integration service requires an authorised person to resume a
  principal. A scheduler is not a person, so a recovery task is opened instead.
- No bulk response, no response from an alert or a finding alone, and no scheduled response.
- No response may touch money, membership or publication, by construction.

## 17. Cross-case intelligence, investigation SLA and escalation

Milestone 7 answers two questions that single-case work cannot: whether two investigations are about
the same thing, and whether the team is keeping the promises it made about how fast it investigates.
Both are stored records with an owner and a time, never a score.

### Relationships are suggestions until a person confirms them

`src/modules/olaji/relationships.ts` owns the link between two cases. A row carries the pair, the
type, the evidence the claim rests on, who suggested it, who confirmed it and why.

```
suggested → confirmed
          ↘ withdrawn
```

- A **suggestion** is inert. It changes no case, no finding and no access.
- **Confirmation** is a person's act. `confirmRelationship` requires `platform.security.manage`,
  accepts only `suggested` rows, and records the actor and the time.
- **Withdrawal** keeps the row and requires a written reason. A withdrawn link is not revived; a new
  claim is recorded instead, so the history of who believed what stays readable.
- The pair is canonical (`canonicalPair` sorts the two ids), so the same two cases cannot be linked
  twice in either direction, whatever the type.

`verifyRelationshipClaim` re-reads both cases' structured references before a link is accepted. A
typed claim that the stored findings do not support is refused with the reason, so a mislabelled
`duplicate` cannot enter the record. `operator_defined` is the one type that needs no evidence, and it
is the only one that is purely a judgement.

### Correlation reads references, not similarities

`src/modules/olaji/correlation.ts` proposes candidates from shared structured references only: the
subject account, the subject organisation, the integration principal, the source event and the
signal type. There is no model, no similarity score and no inference of identity — a shared account
reference is a shared reference, and the rationale says so.

| Shared reference                            | Type                 | Rule                                       |
| ------------------------------------------- | -------------------- | ------------------------------------------ |
| Account + same signal, opened within 7 days | `duplicate`          | Possible duplicate; a person decides       |
| Account, opened after the other case closed | `follow_on`          | Recurrence after closure                   |
| Account                                     | `same_subject`       | Shared reference only, never "same person" |
| Integration principal                       | `shared_integration` | One client reached CARAVAN                 |
| Signal type + organisation                  | `related_pattern`    | A pattern is not proof; a person decides   |

Every pass is bounded: a 90-day window, 50 cases, 25 candidates per case and 200 findings per case.
The pass inserts `suggested` rows and duplicates nothing on a second run. It is available from the
investigations page and from the maintenance runner (`security.correlations_suggested`).

### The investigation SLA is policy in code

`src/modules/olaji/sla/policy.ts` holds `SLA_POLICY` (v1, key `olaji.investigation.sla`). Deadlines
are computed in Africa/Lagos wall clock (fixed +60 minutes, so no DST ambiguity) and stored as UTC.

| Priority | Acknowledgement | Assignment   | First update  | Review        | Resolution    |
| -------- | --------------- | ------------ | ------------- | ------------- | ------------- |
| urgent   | 30 min          | 60 min       | 120 min       | 240 min       | 480 min       |
| high     | 60 min          | 120 min      | 240 min       | 480 min       | 960 min       |
| normal   | 240 business    | 480 business | 960 business  | 1440 business | 2880 business |
| low      | 480 business    | 960 business | 1920 business | 2880 business | 5760 business |

Business minutes run 08:00–18:00, Monday to Friday, in that same wall clock. A warning is raised once
75% of a window has elapsed.

The clock (`src/modules/olaji/sla/clock.ts`) is a stored row per case with a deadline per target, a
`paused_seconds` total and a state:

```
running ⇄ paused → met
        ↘ breached
```

- `judgeClock` is a pure function of the case facts and the stored clock, so the same facts always
  produce the same answer and the unit tests exercise it without a database.
- `refreshSlaClock` runs inside the case workflow after every state change, so a deadline cannot
  drift from the record it describes. `startSlaClock`, `restartSlaClock`, `pauseSlaClock` and
  `resumeSlaClock` are the only other ways the row moves, and each writes an event.
- A pause requires a reason and an actor. Paused time is added to every deadline, so pausing cannot
  quietly buy a breach.
- `ensureSlaClock` backfills a clock for a case opened before this milestone; the maintenance step
  `security.sla_clocks_backfilled` calls it and reports how many it added.
- Breach is recorded once, with the first target that passed, and a clock that has breached stays
  breached: closing the case late does not erase the miss.

### Escalation is a record, not a message

`src/modules/olaji/sla/escalation.ts` raises one row per clock, target and kind, unique on that
triple, so a re-run cannot raise the same escalation twice:

```
open → acknowledged → resolved
```

- `approaching_deadline` fires once a window is 75% elapsed; `breach` fires when it passes.
- `processSlaEscalations` is the maintenance step `security.sla_escalations_raised`. It is bounded,
  dry-run aware and reports counts rather than claiming anything was delivered.
- An escalation also writes an in-app notification (`security.case_sla_escalated`) to the case
  assignee or, with no assignee, to staff who can read security. Outbound delivery belongs to alert
  records; this milestone does not claim to have sent an email or a page.
- Acknowledging or resolving an escalation requires a written reason and is audited.

### Surfaces

- `/admin/security/investigations` — the cross-case view: open cases with their SLA state, cases
  without a clock, overdue work, the escalation queue, and the relationship summary by type and
  status. Every number is a count of stored rows and the page says so.
- `/admin/security/cases/[id]` — an "Investigation SLA" section with each target, its deadline, its
  state and the pause/resume controls, plus the escalation list for that case and the controls the
  viewer's permissions allow.
- The findings page and the investigations page offer the same relationship actions: suggest, confirm
  and withdraw, each with a reason.

### Permissions

| Permission                 | Owner | Admin | Reviewer | Member |
| -------------------------- | ----- | ----- | -------- | ------ |
| `platform.security.read`   | yes   | yes   | yes      | no     |
| `platform.security.manage` | yes   | yes   | no       | no     |

Reading the dashboard, the SLA section and the relationships needs `platform.security.read`.
Confirming, withdrawing, pausing and acknowledging need `platform.security.manage`; the services
check it, so a hidden button is never the only control.

### Limits

- No merging of cases. A `duplicate` suggestion is a prompt for a person, and there is no bulk action.
- No automatic confirmation, ever. Correlation proposes and stops.
- No model, no similarity scoring and no identity inference. A shared reference is not a conclusion.
- No cross-organisation read: a relationship links cases, and the case page still requires the
  security permission.
- No SLA breach that changes access. A missed deadline is recorded and escalated; it never suspends,
  restricts or notifies a subject.
- No outbound channel. Escalations are in-app notifications; the delivery pipeline remains the
  alerting milestone's.

### Verification

- `tests/unit/olaji-sla-policy.test.ts` — business-minute arithmetic across weekends and outside
  hours, every priority's windows, the 75% warning boundary, pause arithmetic, breach ordering, and
  that the labels name deadlines rather than reusing case vocabulary.
- `tests/integration/olaji-investigations.test.ts` — a suggestion is inert until confirmed; a second
  correlation pass inserts nothing; a claim the findings do not support is refused; a member cannot
  confirm; the clock starts with the case, follows assignment and resolution, pauses with a reason,
  and records one breach; escalations are unique per clock, target and kind and are acknowledged
  with a reason; the dashboard counts only stored rows.
- `tests/e2e/olaji-investigations.spec.ts` — a suggestion is proposed, confirmed in the browser, and
  the database agrees; a member without the permission is told so and sees nothing; the dashboard
  does not overflow a phone-width screen.

## 18. The organisation security console and tenant isolation

OLAJI holds records about organisations as well as about people and integrations. Milestone 8 adds
the surface where an organisation reads **its own** security record, and the rules that stop it
reading anyone else's.

### The console reads one tenant and nothing else

Every function in `src/modules/olaji/organisation/console.ts` puts the organisation predicate in the
SQL. None of them loads a row and then decides whether to show it, so a guessed identifier has
nothing to match: there is no parameter that selects a finding, a case, an alert or an event by id.
The identifier that _is_ accepted — the organisation id — is re-checked against the actor's stored,
active membership before any query runs.

### A case is visible only when it belongs exclusively to the organisation

A case carries no organisation column, because a case is a platform container. It becomes visible to
an organisation only when both of these hold:

1. at least one finding on the case names this organisation;
2. no finding on the case names any other subject — another organisation, a person, an integration,
   or no subject at all.

The second clause is the important one. A case that joins this organisation's finding to a member's
finding is a platform investigation: its status, its resolution and its timeline describe the member
as much as the organisation. The organisation sees its own finding, marked "Part of a wider
investigation", and no reference, title, resolution or deadline for the case. `exclusiveCaseFilter`
in the console module is the single implementation, and it is used by the case list, the deadline
list, the overview counts and the export.

### What the console never shows

- Case notes, evidence rows, relationships and assignees.
- Routing explanations, suppression reasons and delivery internals for alerts.
- The person who performed a recorded action; an event says what happened to the organisation.
- Subject identifiers of any kind, including the user id behind a finding.
- Another organisation's row, count, reference or slug.

### Two permissions, neither of which is a platform permission

| Permission            | Owner | Admin | Reviewer | Member |
| --------------------- | ----- | ----- | -------- | ------ |
| `org.security.read`   | yes   | yes   | no       | yes    |
| `org.security.manage` | yes   | yes   | no       | no     |

A platform role grants nothing here. A platform owner with no membership of the organisation is
refused, exactly like a stranger, with the same sentence: the refusal does not reveal whether the
organisation exists. A suspended or invited membership is refused even when the role would allow it,
because `getOrganisationRole` only counts active memberships.

### The organisation's preferences narrow, and cannot widen

`organisation_security_settings` holds one row per organisation:

| Column                | Meaning                                                               |
| --------------------- | --------------------------------------------------------------------- |
| `contact_user_id`     | An **active member of this organisation**, checked against the table. |
| `notify_new_findings` | In-app notification to that contact when a finding names the tenant.  |
| `member_detail`       | `summary` (default) or `detailed`, applied to ordinary members only.  |

Owners and administrators always get the detailed view; the setting only decides what a member sees.
There is no column for a policy, a threshold, a retention window, a channel or a detection rule,
because an organisation must not be able to switch off a platform control. The form says so, and the
schema rejects an unknown detail level rather than storing it.

A change is written in one transaction with an audit event
(`organisation.security_settings.updated`) that carries the previous and next values. The console
shows those events and report downloads, and nothing else from the audit trail.

### Notifications are in-app, and say where to look

`recordFinding` calls `notifyOrganisationOfFinding` when the subject is an organisation. The
notification is written only if the organisation chose a contact and left notifications on. Its body
names no finding detail, and its text states that it is in-app only — CARAVAN has no email, SMS or
push provider, and this milestone does not imply one. The notifications page links to the console
only when the reader still holds an active membership.

### The export is aggregates

`GET /organisations/[slug]/security/export` returns counts by event category, finding level, finding
status, case status, alert state and deadline state. No row names a person, a case, a document or
another organisation, so the file cannot be used to reconstruct a subject. The download requires
`org.security.read`, is audited as `organisation.security_report.exported`, is sent `no-store`, and
escapes every cell — including the organisation name, which is user-supplied and could otherwise
begin a spreadsheet formula.

The privacy threshold in `modules/analytics/privacy` applies to aggregate views of _other_ people's
data. An organisation reading its own record is an authorised individual view, so its own counts are
not suppressed; the threshold is not silently ignored, it does not apply.

### Surfaces

- `/organisations/[slug]/security` — overview counts, investigations, findings, alerts, deadlines,
  events and the console's own activity. Empty states say what is missing and why.
- `/organisations/[slug]/security/settings` — the preferences form for an owner or administrator; a
  read-only notice for everyone else.
- `/organisations/[slug]/security/export` — the CSV summary.
- The organisation section navigation gains a "Security" item, filtered by `org.security.read` like
  every other item.

### Limits

- No organisation-level case workflow. An organisation observes; it does not triage, assign, escalate
  or resolve. Those remain platform actions.
- No per-member security view and no member-level activity report.
- No change to detection, retention or routing from an organisation setting.
- No external delivery. There is no email, SMS or push sender in this milestone.
- No cross-tenant search, and no identifier that addresses another tenant's row.

### Verification

- `tests/unit/organisation-security.test.ts` — the permission matrix, refusal by a platform role,
  suspended membership, one indistinguishable refusal sentence, the closed settings schema and CSV
  formula defusing.
- `tests/integration/organisation-security.test.ts` — two tenants seeded alike: findings, alerts,
  events, deadlines and counts stay separate; a case spanning two organisations is hidden from both;
  a case sharing an organisation with a person is hidden; summary versus detailed views; a member
  cannot change preferences and an owner can, with an audit row; a contact from another tenant is
  refused; notifications respect the setting; the export names nobody; a removed member gets no link;
  an expired event is not counted.
- `tests/e2e/organisation-security.spec.ts` — the owner reads the console and the member gets the
  summary; the member's settings page is read-only; the owner saves and the change appears; the CSV
  downloads with this tenant's aggregates; a non-member gets a 404.

The browser run is not optional. `PGlite` returns a `Date` for a raw `max(timestamptz)`, while
node-postgres returns a string, so the first e2e run against real PostgreSQL found a 500 in the
overview that no unit or integration test could see. `toDate` in `console.ts` now normalises the
value, and the integration test asserts the field is a `Date` so the contract is written down even
where the driver cannot break it.
