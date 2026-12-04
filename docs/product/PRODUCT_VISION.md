# Product vision

> This is the short statement. The detailed specification set is
> [`PRODUCT_REQUIREMENTS.md`](PRODUCT_REQUIREMENTS.md), [`CUSTOMER_PERSONAS.md`](CUSTOMER_PERSONAS.md),
> [`USER_JOURNEYS.md`](USER_JOURNEYS.md), [`OPPORTUNITY_TAXONOMY.md`](OPPORTUNITY_TAXONOMY.md),
> [`COMPETITIVE_LANDSCAPE.md`](COMPETITIVE_LANDSCAPE.md), [`BUSINESS_MODEL.md`](BUSINESS_MODEL.md),
> [`PRICING_STRATEGY.md`](PRICING_STRATEGY.md),
> [`GLOBAL_EXPANSION_STRATEGY.md`](GLOBAL_EXPANSION_STRATEGY.md),
> [`PRODUCT_ROADMAP.md`](PRODUCT_ROADMAP.md), [`SUCCESS_METRICS.md`](SUCCESS_METRICS.md) and
> [`docs/architecture/COMPLETE_SYSTEM_SPECIFICATION.md`](../architecture/COMPLETE_SYSTEM_SPECIFICATION.md).

## 1. The problem

Funding information in Nigeria is fragmented, stale and frequently wrong. Opportunities are
announced on a funder's page, repeated by an aggregator without a date, forwarded on WhatsApp, and
then applied for by people who were never eligible or who miss a deadline that changed three weeks
ago. Applicants cannot tell a real programme from a lead-generation page. Funders cannot tell which
platform sends them serious applicants.

The cost is not only wasted applications. It is the credible applicant who stops trying.

## 2. The promise

CARAVAN will be a funding and opportunity infrastructure platform where:

- every listed opportunity is traceable to an official source, checked by a named person, and
  carries a visible "last checked" date;
- eligibility and requirements are stated plainly, in the applicant's terms;
- an applicant can see what they need to prepare, track what they have, and apply without losing
  documents or deadlines;
- a funder can reach applicants who actually qualify.

The differentiator is not the number of listings. It is that a listing can be defended.

## 3. Who it serves

| Segment      | Examples                                                                                          | What they need                                                          |
| ------------ | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Individuals  | Entrepreneurs, students, researchers, professionals, innovators                                   | Eligibility clarity, document checklists, deadlines                     |
| Businesses   | Startups, micro-businesses, SMEs, corporations                                                    | Grant versus loan versus equity, co-funding rules, compliance documents |
| Institutions | NGOs, charities, hospitals, universities, schools, research institutes, government-related bodies | Multi-user access, organisation verification, programme reporting       |

The platform must eventually support grants, business and startup funding, research funding, NGO
funding, healthcare funding, educational funding, fellowships, scholarships, competitions, tenders,
procurement, development programmes, investment opportunities and other legitimate opportunities.
The schema already distinguishes fifteen opportunity types; the product does not yet support all of
their workflows.

## 4. Principles

1. **Trust before growth.** A smaller verified catalogue beats a larger unverified one.
2. **Real opportunities, not fabricated listings.** No invented funder, amount, deadline or metric.
3. **Verifiable information with source provenance.** Every claim has a source and a check date.
4. **Security and privacy by default.** Applicant documents are private; access is authorised
   server-side.
5. **Nigeria first, globally scalable.** Country configuration, not hardcoded assumptions.
6. **Accessible experiences** for different applicant categories, devices and connection speeds.
7. **Transparent eligibility and funding requirements**, including "not stated".
8. **Sustainable commercial infrastructure.** Free tier plus paid plans, priced after evidence.
9. **Reliable automation with human oversight.** Machines discover; people verify.
10. **Measurable customer outcomes.** Track applications and results, not page views.

## 5. What trust means operationally

Trust is a workflow, not a slogan:

- a source registry with per-source allow-lists and a written source policy;
- deterministic extraction that records `not_stated` rather than guessing;
- an append-only change log when a source page moves;
- evidence as quoted text, accepted by a named reviewer;
- a seven-item checklist, three items of which cannot be waived;
- publication as a separate permission, gated on freshness;
- automatic suspension when a material fact changes;
- a public "last checked" date and a link to the official source.

See [`docs/architecture/OPPORTUNITY_DATA_GOVERNANCE.md`](../architecture/OPPORTUNITY_DATA_GOVERNANCE.md)
and [`docs/REVIEW_WORKFLOW.md`](../REVIEW_WORKFLOW.md).

## 6. Commercial model (intended, not approved)

A tiered subscription is the intended model. [`PRICING_STRATEGY.md`](PRICING_STRATEGY.md) refines the
earlier placeholder figures into six tiers: Free, Starter, Pro, Business, Enterprise and Institutional
(from $19, $49, $99 and $249 respectively, with a new $9-class entry tier). **Every price is a
recommendation awaiting owner approval.** None is implemented, no payment provider is connected, and
no customer has been charged.

Payment providers named for the Nigerian market are Paystack and Flutterwave. Both are sandbox-only
until legal, tax and operational readiness is confirmed.

## 7. The CARAVAN Freebuff programme

An owner-provided programme specification ("Freebuff") is expected to sit on top of the platform.
The specification has not been supplied. Nothing in the repository implements, prices or markets it.
When the specification arrives it will be treated as a product requirement, not as a reason to
change the trust model.

## 8. Stage plan

| Stage           | Outcome                                               | State                  |
| --------------- | ----------------------------------------------------- | ---------------------- |
| Foundation      | Repository, architecture, security policy, governance | This prompt            |
| Public platform | Website, pathways, legal drafts, catalogue shell      | Implemented            |
| Identity        | Accounts, sessions, organisations, roles              | Implemented            |
| Registry        | Funder and opportunity records with provenance        | Implemented (no data)  |
| Discovery       | Source registry, safe retrieval, extraction, dedupe   | Implemented (disabled) |
| Review          | Human verification, evidence, lifecycle               | Implemented            |
| Search          | Weighted full-text search and facets                  | Next (P09)             |
| Readiness       | Eligibility matching, document checklists             | Planned                |
| Applications    | Tracker, secure documents, notifications              | Planned                |
| Commerce        | Plans, entitlements, sandbox payments                 | Planned                |
| Administration  | Admin console, source and user management             | Planned                |
| Expansion       | Abuja coverage, UK/London market                      | Planned                |

## 9. Non-goals

- A generic grant-search aggregator that lists anything it can scrape.
- Automated application submission without the applicant's review.
- Financial advice, legal advice, or a guarantee of funding.
- Lending, custody of funds, or acting as an intermediary for payments between funders and
  applicants.
- Selling applicant data.

## 10. How success will be measured

Only with real data, and never with invented numbers:

- verified opportunities live at any time;
- median age of the last source check on a published record;
- percentage of published records with accepted evidence for amount and deadline;
- applicant-reported outcomes (submitted, shortlisted, funded);
- time from discovery to verification;
- subscription conversion and retention, once billing exists.

Until the platform is deployed with real records, every one of these is "no data", and the product
must say so.
