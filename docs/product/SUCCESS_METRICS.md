# Success metrics

**No metric in this document has a current value other than "no data".** The platform has never
served a real user, published a real opportunity or processed a payment. Any number presented as
current would be invented.

Two categories are distinguished throughout:

- **Measured** — computable today from the schema, once data exists.
- **Target** — a proposed threshold, clearly labelled, not a result.

## 1. Supply metrics

| Metric                      | Definition                                                                     | Source                        | Current | Proposed target                   |
| --------------------------- | ------------------------------------------------------------------------------ | ----------------------------- | ------- | --------------------------------- |
| Verified opportunities live | Count of `opportunities` in `published` with `closes_at` null or in the future | `opportunities`               | no data | 25 at launch, 150 within 6 months |
| Active sources              | Count of `discovery_sources` with a successful check in the last 30 days       | `discovery_sources`           | no data | 40 at launch                      |
| Source freshness            | Median days between `last_success_at` and now, across active sources           | `opportunity_sources`         | no data | ≤ 14 days                         |
| Stale published records     | Count of published records with `last_source_checked_at` older than 60 days    | `opportunities`               | no data | 0                                 |
| Verification turnaround     | Median hours from `pending_review` to `verified`                               | `opportunity_status_history`  | no data | ≤ 72 hours                        |
| Discovery yield             | Candidates promoted to draft ÷ candidates discovered, per source               | `discovery_candidates`        | no data | > 10% for a good source           |
| Duplicate detection rate    | Confirmed duplicates ÷ candidates assessed                                     | `discovery_candidate_matches` | no data | > 90% of true duplicates caught   |
| Expiry accuracy             | Expired records still visible ÷ records that passed their closing date         | `opportunities`               | no data | 0                                 |
| Correction incidents        | Published records materially corrected after publication, per 100 published    | `audit_events`                | no data | < 2                               |

Formulas, stated precisely:

```
source_freshness_median = median(now − last_success_at) over active sources
verification_turnaround_median = median(verified_at − pending_review_at)
duplicate_detection_rate = confirmed_duplicates / duplicates_in_sample
expiry_accuracy = 1 − (expired_but_visible / records_past_closing_date)
```

## 2. Demand and activation metrics

| Metric                    | Definition                                                                            | Source                             | Current | Proposed target |
| ------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------- | ------- | --------------- |
| Registration completion   | Verified accounts ÷ registration attempts                                             | `users`, `auth_events`             | no data | > 60%           |
| Activation                | Accounts with a completed eligibility profile and ≥ 1 saved opportunity within 7 days | `applicant_profiles`, saved tables | no data | > 35%           |
| Search-to-save conversion | Sessions with ≥ 1 save ÷ sessions with a catalogue search                             | analytics (consent-gated)          | no data | > 15%           |
| Assessment completion     | Assessments completed ÷ assessments started                                           | `assessments` (planned)            | no data | > 80%           |
| Assessment usefulness     | "Was this accurate?" positive ÷ responses                                             | in-product survey                  | no data | > 80%           |
| Workspace usage           | Accounts with ≥ 1 active application workspace ÷ activated accounts                   | `applications` (planned)           | no data | > 40%           |
| Checklist completion      | Workspaces marked ready ÷ workspaces created                                          | `applications`                     | no data | > 50%           |

```
activation_rate = accounts_with_profile_and_save_within_7d / verified_accounts
search_to_save = sessions_with_save / sessions_with_search
```

## 3. Quality and trust metrics

| Metric                           | Definition                                                                         | Source                      | Current | Proposed target         |
| -------------------------------- | ---------------------------------------------------------------------------------- | --------------------------- | ------- | ----------------------- |
| Evidence coverage — amount       | Published records with an accepted `award_amount` claim ÷ published                | `opportunity_evidence`      | no data | > 70%                   |
| Evidence coverage — deadline     | Published records with an accepted `deadline` claim or a verified rolling deadline | `opportunity_evidence`      | no data | > 90%                   |
| Checklist waiver rate            | Waived items ÷ assessed items                                                      | `opportunity_verifications` | no data | monitored, not targeted |
| Public dispute rate              | Correction requests upheld ÷ published records                                     | support records             | no data | < 1%                    |
| Fraud reports upheld             | Upheld reports ÷ reports received                                                  | review records              | no data | measured, no target     |
| Time to removal of a bad listing | Median hours from report to suspension                                             | `audit_events`              | no data | ≤ 24 hours              |

## 4. Commercial metrics

| Metric                    | Definition                                                 | Source                        | Current | Proposed target                      |
| ------------------------- | ---------------------------------------------------------- | ----------------------------- | ------- | ------------------------------------ |
| Trial-to-paid conversion  | Paid subscriptions ÷ trials started                        | billing (planned)             | no data | > 15%                                |
| Free-to-paid conversion   | Paid ÷ (paid + active free) per month                      | billing                       | no data | > 3%                                 |
| ARPA                      | Monthly recurring revenue ÷ paying accounts                | billing                       | no data | measured                             |
| Churn                     | Cancelled ÷ active at period start, monthly                | billing                       | no data | < 5% monthly                         |
| Involuntary churn         | Cancellations caused by failed payment ÷ active            | billing                       | no data | < 1%                                 |
| Payment success rate      | Provider-confirmed payments ÷ attempts                     | provider webhooks             | no data | > 95%                                |
| Cost per verified listing | (review minutes × loaded rate + infra) ÷ verified listings | time tracking + infra billing | no data | measured before pricing is finalised |
| Gross margin              | (revenue − payment fees − infra − review cost) ÷ revenue   | finance                       | no data | > 60% once review is efficient       |
| CAC                       | Acquisition spend ÷ new paying accounts                    | finance                       | no data | < 3 months of ARPA                   |
| Enterprise retention      | Enterprise contracts renewed ÷ due for renewal             | contracts                     | no data | > 90%                                |

```
churn_monthly = cancelled_in_period / active_at_period_start
arpa = mrr / paying_accounts
gross_margin = (revenue − payment_fees − infra − attributable_review_cost) / revenue
cac_payback_months = cac / arpa
```

## 5. Operational metrics

| Metric                 | Definition                                  | Current | Proposed target       |
| ---------------------- | ------------------------------------------- | ------- | --------------------- |
| Review queue depth     | Records in `pending_review`                 | no data | < 50                  |
| Oldest queued record   | Age of the oldest `pending_review` record   | no data | < 7 days              |
| Open claim conflicts   | `opportunity_evidence` in conflict state    | no data | 0 unresolved > 7 days |
| Failed discovery runs  | Runs ending in error ÷ runs                 | no data | < 5%                  |
| Job success rate       | Scheduled jobs succeeding ÷ scheduled       | no data | > 99%                 |
| Uptime                 | Successful health checks ÷ total            | no data | 99.5%                 |
| p95 catalogue latency  | Server response time at the 95th percentile | no data | < 400 ms              |
| Support first response | Median hours to first human reply           | no data | < 24 hours            |
| Incident count         | Sev-1 and Sev-2 incidents per month         | no data | measured              |

## 6. Anti-metrics (things that must not be optimised)

| Anti-metric                 | Why it is dangerous                                   |
| --------------------------- | ----------------------------------------------------- |
| Total listings              | Rewards publishing unverified records                 |
| Page views                  | Rewards traffic that does not convert to applications |
| Sign-ups without activation | Rewards friction-free registration with no value      |
| Time on site                | Rewards confusion                                     |
| Email volume                | Rewards noise                                         |
| "Opportunities found" by AI | Rewards volume over verification                      |

## 7. Instrumentation requirements

To compute the metrics above, the platform needs:

1. `opportunity_status_history` timestamps (exists) for turnaround and freshness.
2. Assessment records with profile version and outcome (planned, M1).
3. Consent-gated product analytics for search, save and conversion events (planned, M5).
4. Billing events from the provider, stored verbatim and reconciled (planned, M3).
5. Reviewer time tracking, even if manual, for cost per listing (operational, M1).
6. Support ticket categories and timestamps (operational).

Until 1–6 exist, the honest report is "no data", and the product must say so rather than estimate.

## 8. Reporting cadence (proposed)

| Cadence   | Report                                   | Owner                 |
| --------- | ---------------------------------------- | --------------------- |
| Weekly    | Supply and queue health                  | Operations            |
| Monthly   | Demand, activation, conversion           | Product               |
| Monthly   | Cost per listing and margin              | Finance               |
| Quarterly | Trust metrics and correction incidents   | Product + Review lead |
| Quarterly | Pricing review against FX and conversion | Owner                 |
