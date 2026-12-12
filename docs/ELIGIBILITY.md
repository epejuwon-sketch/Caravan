# Eligibility matching and personalised recommendations

Milestone 7. CARAVAN compares an applicant's own profile against the requirements a published,
verified record states, explains every verdict, and separates what is known from what is not.

The design rule behind all of it: **a match is a decision aid, not a decision.** CARAVAN never
declares an applicant eligible, never predicts funding, and never invents a requirement.

## What is evaluated

Only records that pass the same predicate as the public catalogue (`publicVisibilityConditions` in
`src/modules/opportunities/repository.ts`) are considered: published, verified, not deleted, and
not past their deadline. Drafts, unverified records, records withdrawn for review and expired
programmes can never appear in a recommendation, a saved match or an AURIELA explanation.

## The applicant profile

`applicant_profiles` (migration `0007`) holds one profile per **scope**:

| Scope                                | Ownership        | Who can read      | Who can write                          |
| ------------------------------------ | ---------------- | ----------------- | -------------------------------------- |
| Personal (`organisation_id is null`) | the user         | only that user    | only that user                         |
| Organisation (`organisation_id set`) | the organisation | any active member | roles with `org.update` (owner, admin) |

Profiles are private. Nothing in a profile is published, sent to a funding provider, or shown to
another organisation. `loadProfile` re-authorises against the database-loaded memberships on every
call, so changing an identifier in a request cannot reach another organisation's profile.

Fields the engine can use: applicant type, country, region, legal structure, registration status and
types, founding year, business stage, sectors, team size, annual revenue and its currency, co-funding
capacity, education level, certifications, project themes, funding purpose and age. Every field is
optional; a missing field is "not stated", never a failure.

Two switches matter:

- `matching_enabled` — off means the profile is stored but nothing is compared.
- `use_financials_for_matching` — off (the default) means revenue requirements are reported as
  unknown rather than evaluated.

## Requirement verdicts

`evaluateRequirement` (`src/modules/eligibility/evaluate.ts`) is a pure function: same inputs, same
verdict. Each verdict is one of:

| Verdict        | Meaning                                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `met`          | The profile satisfies the stated requirement.                                                                             |
| `not_met`      | The profile contradicts the stated requirement.                                                                           |
| `unknown`      | The record is comparable, but the profile lacks the fact. Resolvable by the applicant.                                    |
| `needs_review` | CARAVAN cannot compare it (unstructured text, a different currency, a qualification it cannot rank). A person must check. |

Rules per `eligibility_kind`:

| Kind                                       | Comparison                                     | Notes                                                                  |
| ------------------------------------------ | ---------------------------------------------- | ---------------------------------------------------------------------- |
| applicant type (derived)                   | opportunity `applicant_types` vs profile type  | An empty list is silence, not "anyone".                                |
| geography (derived)                        | `country_code` when scope is national or local | Only when no geography requirement row exists.                         |
| geography                                  | `countryCodes` / `regionCodes`                 | A region-only record with no region on the profile is `unknown`.       |
| registration                               | `registrationTypes`                            | `in_progress` is `unknown`; `unregistered` is `not_met`.               |
| organisation age / operating history       | `minYears` / `maxYears` vs founding year       | No founding year → `unknown`.                                          |
| revenue                                    | `minAmount` / `maxAmount` / `currencyCode`     | Different currency → `needs_review`. No FX conversion exists.          |
| sector, project requirement, certification | list overlap                                   | Empty profile list → `unknown`; no structured values → `needs_review`. |
| business stage                             | `stages`                                       |                                                                        |
| applicant age                              | `minAge` / `maxAge`                            |                                                                        |
| education                                  | `minimumLevel`                                 | Exact match only; ranking levels would invent an order.                |
| co-funding / matching funds                | `percentage` vs capacity                       |                                                                        |
| required document                          | never verifiable                               | Always `unknown`, with the documents named.                            |
| exclusion                                  | country, region, sector, applicant type        | A match disqualifies; an unstructured exclusion is `needs_review`.     |

## Outcome and score

The outcome is derived, in order:

1. any failed mandatory or exclusion requirement → `conflicts`
2. any mandatory requirement needing a person → `needs_review`
3. any mandatory requirement the profile cannot answer → `unknown`
4. otherwise → `meets`

`score` is the percentage of requirements that **could** be evaluated that are met. It is `null`
when a mandatory requirement failed, or when nothing could be evaluated. Unknown and needs-review
requirements are excluded from both numerator and denominator, so a missing profile field can never
lower a score. The interface always states that the percentage measures coverage of stated criteria
and is not a probability of funding.

## Persistence

Evaluations are written to `eligibility_evaluations` only when the applicant asks: "Save this match"
(`saveMatch`) or "Ask AURIELA to explain" (`explainMatch`). A page render never writes. Saving is an
upsert keyed on `(profile_id, opportunity_id)`, so repeated clicks cannot duplicate rows, and the
stored verdicts, counts, outcome and score are recalculated each time.

Deleting a profile cascades to its evaluations. Both actions write audit events
(`profile.created`, `profile.updated`, `profile.deleted`, `match.saved`) with field names and
outcomes only — never the values the applicant entered.

## AURIELA integration

`explainMatch` computes the evaluation, converts it to a `MatchContext`, and calls
`answerQuestion` with that context. The prompt carries the verdicts inside an authoritative
`EVALUATION` block and instructs the model not to recalculate or contradict them. Retrieval is by
record id, so the explanation cannot drift to a different programme. The model's output is still
validated against that single record by `validateAnswer`.

When no provider is configured, the match page says so and shows the deterministic breakdown, which
does not depend on an AI provider at all.

AURIELA also calls the engine directly (`recommendOpportunities` in
`src/modules/auriela/recommendations.ts`) when a question is about finding funding: the same
evaluation, mapped to `appears_eligible`, `appears_ineligible` or `insufficient_information` and
ranked deterministically. `MatchFilters` gained multi-value `fundingTypes`/`countryCodes`, a category
filter, `closesWithinDays` and `amountFloor`/`amountCeiling`, all supplied by the question and never
invented. The status is a decision aid: it says what the engine could check, not whether funding
will be awarded.

## Interface

| Route                           | Purpose                                                                                                                              |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `/profile`                      | Personal applicant profile, completeness and matching preferences.                                                                   |
| `/organisations/[slug]/profile` | Organisation profile; readable by members, editable with `org.update`.                                                               |
| `/matches`                      | Ranked recommendations with filters (funding type, country, closing window) and an opt-in view of records the profile does not meet. |
| `/matches/[slug]`               | Requirement-by-requirement explanation, what is still open, save and AURIELA actions.                                                |

Empty states are honest: "no suitable verified opportunity found" is a real result, not a
placeholder.

## Testing

- `tests/unit/eligibility-evaluate.test.ts` — every rule, both directions, plus outcome aggregation,
  score suppression and the "missing field is unknown" invariant.
- `tests/unit/profile-validation.test.ts` — input coercion, list bounds, revenue pairing, age scope.
- `tests/unit/auriela-prompt.test.ts` — the evaluation block, its instructions and frame-marker
  sanitisation.
- `tests/e2e/eligibility.spec.ts` — profile → recommendations → explanation → conflicts, with seeded
  published, unverified and NGO-only records.
- `tests/e2e/auriela-provider.spec.ts` — the explanation path against the stub provider, including a
  captured prompt assertion that the deterministic evaluation was sent.

## Deliberately not built yet

No matching on free-text descriptions, no relevance learning, no saved-search alerts, no
cross-currency comparison, no scoring of documents, and no claim that any of the above exists.
