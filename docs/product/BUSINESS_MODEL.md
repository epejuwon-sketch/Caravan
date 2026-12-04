# Business model

Status: strategy. No price in this document is approved, no revenue figure is a forecast, and no
customer, contract or payment exists.

## 1. What is being sold

CARAVAN sells three things, in order of defensibility:

1. **A verified answer.** A listing that has a source, a named reviewer, a checklist and a
   last-checked date. This is expensive to produce and hard to fake.
2. **A workflow.** Qualification, document preparation, application tracking and team access. This
   is where recurring value sits, because it is used every week, not once.
3. **Access to demand.** For funders, a channel to applicants who actually qualify.

A listing alone is a commodity. Free government portals publish authoritative listings
(`COMPETITIVE_LANDSCAPE.md` S3, S4) and a global NGO library sells a year of access for $199 (S5).
Any model that charges primarily for _seeing_ opportunities is competing with free.

## 2. Cost structure

The cost base is unusual: the largest cost is human review, not infrastructure.

| Cost                 | Driver                                            | Notes                                                               |
| -------------------- | ------------------------------------------------- | ------------------------------------------------------------------- |
| Verification labour  | Opportunities reviewed per week × time per review | The real COGS. Must be measured, never estimated into a plan        |
| Engineering          | Fixed                                             | Small team                                                          |
| Hosting and database | Traffic, storage, PITR retention                  | Small at launch                                                     |
| Object storage       | Documents stored and egress                       | Grows with paid users, not free users                               |
| Email                | Messages sent                                     | Trivial per unit, material at scale                                 |
| Payment fees         | Percentage of collected revenue                   | Provider schedule must be read from the provider; not asserted here |
| AI inference (later) | Tokens per assisted action                        | Must be capped per feature                                          |
| Support              | Tickets per 100 accounts                          | Rises with enterprise                                               |
| Legal and compliance | Fixed, plus per-country                           | Nigeria first, then UK                                              |

**Unit economics that must be measured before any forecast:**

- `cost_per_verified_listing = review_minutes × loaded_reviewer_rate + discovery_infra_cost`
- `gross_margin = (revenue − payment_fees − hosting − storage − AI − review_cost_attributable) / revenue`
- `review_capacity_per_month = reviewer_hours × listings_per_hour`

None of these numbers exist yet. They are the first measurements of the operating phase, not
assumptions to be invented now.

## 3. Revenue streams evaluated

| #   | Stream                           | Fit              | Evidence                                                                           | Readiness                 | Verdict                                |
| --- | -------------------------------- | ---------------- | ---------------------------------------------------------------------------------- | ------------------------- | -------------------------------------- |
| 1   | Individual subscriptions         | Medium           | Individuals have low and irregular willingness to pay; free portals anchor at zero | Needs entitlement system  | Secondary tier, low price, high volume |
| 2   | SME subscriptions                | High             | SMEs need compliance documents, tenders and loan terms repeatedly                  | Needs workflow            | **Core**                               |
| 3   | Business subscriptions           | High             | Multi-user, document-heavy, deadline-driven                                        | Needs seats               | **Core**                               |
| 4   | Enterprise contracts             | High value, slow | Requires SSO, reporting, audit export, procurement review                          | 12–18 months out          | Later, high margin                     |
| 5   | Institutional subscriptions      | High             | Universities and hospitals manage many applicants                                  | Needs multi-profile       | Later                                  |
| 6   | NGO and nonprofit plans          | Medium           | A $199/year library sets a low anchor (S5)                                         | Needs org verification    | Volume tier, modest price              |
| 7   | Premium opportunity intelligence | Medium           | Requires data depth CARAVAN does not yet have                                      | Depends on catalogue size | Later, only with real data             |
| 8   | Funding readiness services       | High             | Willingness to pay for outcomes, not listings; human-assisted                      | Needs operations          | **Near-term service**                  |
| 9   | Application management services  | Medium           | Labour-intensive, hard to scale                                                    | Needs workflow first      | Later                                  |
| 10  | API access                       | Medium           | Only valuable once data is trusted and broad                                       | Post-launch               | Later                                  |
| 11  | Data intelligence services       | Low now          | Would require selling aggregates; reputational and legal risk                      | —                         | Deferred; never personal data          |
| 12  | Institutional partnerships       | High             | Funders want qualified applicants                                                  | Needs funder-side product | Later                                  |

## 4. Recommended model

**Subscription-first, workflow-led, with a paid service layer.**

- **All published opportunities are free to browse.** This is a trust and distribution decision:
  the catalogue is the proof of the claim, and gating it would suppress the only thing that makes
  the brand credible.
- **Paid tiers sell workflow**: matching, document library with expiry, application tracking, alerts,
  team seats, reporting.
- **A readiness service** (human-assisted review of an application pack) is the fastest route to
  revenue while the software workflow is still being built. It is sold as a service, priced per
  engagement, and delivered by trained staff.
- **Institutional contracts** come after the product can demonstrate multi-user controls and
  reporting.
- **Never sell applicant data.** Not as a stream, not as an experiment.

Rationale: it monetises the part competitors cannot copy quickly (verification and workflow), avoids
competing with free portals on listings, and produces revenue before the full platform exists.

## 5. Willingness to pay: what the evidence supports

| Evidence                                                         | Implication                                                      |
| ---------------------------------------------------------------- | ---------------------------------------------------------------- |
| Free government portals exist (S3, S4)                           | Price for discovery must be zero or near zero                    |
| An NGO library costs $199/year with frequent deep discounts (S5) | NGO willingness to pay for content alone is low                  |
| Candid charges from $1,199/year for data depth (S2)              | Institutions pay for depth and compliance, not for listings      |
| Instrumentl sells workflow from a four-figure annual price (S1)  | Teams pay for workflow when grants are a meaningful revenue line |
| BOI's products are loans (S6)                                    | SME demand is for capital access and readiness, not for a list   |

These are anchors, not proof of Nigerian willingness to pay. That must be tested with real offers.

## 6. Go-to-market sequence

1. **Supply first.** A catalogue with no verified Nigerian opportunities is worthless. Recruit 20–40
   sources, verify the first cohort, and publish only what is verified.
2. **Trust artefacts.** Publish the verification method, the source policy and the last-checked date
   on every record. This is the marketing.
3. **Demand through usefulness.** Free catalogue, free eligibility check, free document checklist.
   Capture accounts at the point of value.
4. **Convert on workflow.** When a user has two applications in flight, they need tracking and
   reminders. That is the upgrade moment.
5. **Service revenue in parallel.** Readiness reviews for SMEs and NGOs, priced per engagement.
6. **Institutional sales after proof.** Only after the product can show multi-user controls,
   reporting and an audit trail.

## 7. Moats

| Moat                                        | Strength     | Why                                                              |
| ------------------------------------------- | ------------ | ---------------------------------------------------------------- |
| Verification operation and reviewer network | High         | Slow to build, hard to fake, compounds with source relationships |
| Provenance data model                       | Medium–high  | Competitors would have to rebuild their schema and workflow      |
| Source relationships                        | Medium       | Funders prefer a platform that represents them accurately        |
| Applicant outcome data                      | High (later) | Only exists if the workflow is used; improves matching           |
| Brand trust                                 | High         | The consequence of the first four                                |

Not a moat: catalogue size, which any scraper can match.

## 8. Risks to the model

| Risk                                           | Effect                 | Mitigation                                                                                               |
| ---------------------------------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------- |
| Verification cost exceeds subscription revenue | Negative gross margin  | Measure cost per listing from day one; cap free-tier review volume; price the service layer at cost-plus |
| Nigerian price sensitivity                     | Low conversion         | Local currency pricing, annual discount, low entry tier, service revenue                                 |
| Free portals expand coverage                   | Discovery commoditised | Compete on workflow and verification, not coverage                                                       |
| A funder disputes a listing                    | Reputational           | Evidence trail, correction workflow, withdrawal process                                                  |
| Regulatory change (NDPA, tax, payments)        | Cost and delay         | Counsel review before launch; sandbox-only payments until approved                                       |
| Reviewer supply                                | Throughput ceiling     | Train reviewers, tool the queue, prioritise high-value sources                                           |

## 9. What would make this business fail

Stated plainly, because a model that cannot fail is not a model:

1. Publishing unverified listings to look bigger, destroying the only differentiator.
2. Pricing discovery, which is free elsewhere.
3. Building the workflow before there is a catalogue worth applying to.
4. Underestimating review cost and discovering it after taking annual subscriptions.
5. Selling data or leads to recover a shortfall.

## 10. Approval status

| Item                                                 | Status                                              |
| ---------------------------------------------------- | --------------------------------------------------- |
| Model shape (subscription + service + institutional) | Proposed, awaiting owner approval                   |
| Prices                                               | Proposed in `PRICING_STRATEGY.md`, **not approved** |
| Revenue forecasts                                    | Deliberately absent; no data exists to support one  |
| Payment providers                                    | Named, not contracted                               |
