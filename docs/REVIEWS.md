# Organisation reviews, notifications and administration

Milestone 9 adds the internal workflow an organisation runs around an application, the in-app
notification channel, and read-only platform oversight. Everything here is internal: nothing in this
milestone contacts a funding provider, changes an application's recorded status, or predicts funding.

## What exists

| Area                                                      | Module                                                                  | Entry point                              |
| --------------------------------------------------------- | ----------------------------------------------------------------------- | ---------------------------------------- |
| Review criteria, assignment, assessments, comments, state | `src/modules/reviews/service.ts`                                        | `/organisations/[slug]/reviews/[id]`     |
| Scoring                                                   | `src/modules/reviews/scoring.ts`                                        | Internal score panel                     |
| Review state rules                                        | `src/modules/reviews/state.ts`                                          | Shared by service, UI and tests          |
| Review queue helpers                                      | `src/modules/reviews/service.ts` (`reviewStatesFor`, `listReviewQueue`) | `/organisations/[slug]/reviews`          |
| Review dashboard aggregates                               | `src/modules/reviews/dashboard.ts`                                      | `/organisations/[slug]/dashboard`        |
| Activity log                                              | `src/modules/audit/organisation-activity.ts`                            | `/organisations/[slug]/activity`         |
| In-app notifications                                      | `src/modules/notifications/in-app.ts`                                   | `/notifications`, header badge           |
| Platform oversight                                        | `src/modules/admin/oversight.ts`                                        | `/admin/organisations`, `/admin/reviews` |

## Review lifecycle

```
none ──assign reviewer──▶ assigned ──assess / comment──▶ in_review
                            │                              │
                            └──────── complete ────────────┴──▶ completed ──reopen──▶ in_review
```

`allowedReviewStates` in `state.ts` is the single source of truth. `completeReview` additionally
refuses to close a review while any active required criterion has no assessment from any reviewer.
The recommendation (`proceed`, `further_preparation`, `do_not_proceed`) is stored on the review and
is labelled everywhere as an internal recommendation. It does not touch `applications.status`.

## Scoring

`computeReviewScores` reports what reviewers recorded:

- `meets` = 1.0, `partially_meets` = 0.5, `does_not_meet` = 0.0.
- Per reviewer: `100 × Σ(weight × value) / Σ(weight)` over the criteria that reviewer assessed.
- `unable_to_assess` and missing assessments are excluded, never counted as zero.
- `averageCompletePercent` is the mean over reviewers who assessed every active required criterion.
- `coverage.unassessedRequired` names the required criteria nobody has assessed yet.

The panel states "Internal preparation score, not a probability of funding" next to every number.

## Visibility rules

| Reader                   | Criteria, verdicts, internal notes | Information requests and replies | Documents                      |
| ------------------------ | ---------------------------------- | -------------------------------- | ------------------------------ |
| Applicant                | No                                 | Yes                              | Own application's documents    |
| Assigned reviewer        | Yes                                | Yes                              | Application's documents (read) |
| Organisation admin/owner | Yes                                | Yes                              | Application's documents        |
| Platform administrator   | No                                 | No                               | No                             |

`loadReviewDetail` computes the viewer and filters comments before the data reaches a component, so
an internal note cannot leak through a prop. `canReadInternal` is true for roles holding
`org.applications.read` and for the reviewer assigned to that application; it is never granted by a
client-supplied identifier.

## Notifications

`notify` / `notifyMany` insert rows in `notifications` for a named user. Types used in this milestone:
`review_assigned`, `review_information_requested`, `review_response`, `review_completed`. The header
shows an unread count read from the database on each request. There is no email or push sender yet —
the interface does not claim one.

## Platform oversight

`listOrganisationDirectory`, `getOrganisationOversight` and `listReviewOversight` require
`platform.organisations.read` and are read-only. Opening an organisation writes an
`organisation.viewed` audit event. The oversight detail deliberately omits documents, applicant
personal records and private review notes; the page says so instead of implying full access.

## Deliberate limits

- No reviewer "score" is ever presented as a funding probability or as a decision.
- No provider-facing output, no submission, no status automation.
- No email/push notifications, no scheduled reminders.
- No user suspension, impersonation, bulk operations or organisation merging.
- Oversight cannot read or download applicant documents, by design and by test.
