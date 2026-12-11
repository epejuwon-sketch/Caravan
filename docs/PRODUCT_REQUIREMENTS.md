# CARAVAN — Product Requirements

Status: living document, owned by the product architecture. Last reviewed in milestone 1.

## 1. Mission

Build funding and opportunity infrastructure that helps people and institutions in Nigeria find,
understand, qualify for and pursue legitimate funding — and that can expand internationally
without a rewrite.

CARAVAN is not a funding provider, a broker or a guarantor. It is a discovery, verification and
workflow layer between applicants and the organisations that fund them.

## 2. Who CARAVAN serves

| Actor                                        | Primary need                                                        |
| -------------------------------------------- | ------------------------------------------------------------------- |
| Individuals and entrepreneurs                | Find funding they can actually qualify for; understand requirements |
| Startups and SMEs                            | Track applications, deadlines and documents as a team               |
| NGOs and nonprofits                          | Find institutional and philanthropic funding; manage grant evidence |
| Hospitals and healthcare organisations       | Discover health and infrastructure funding                          |
| Universities and research institutions       | Research funding, fellowships and partnerships                      |
| Government and public institutions           | Procurement, programme funding and co-financing                     |
| Foundations, investors and funding providers | Reach qualified applicants with accurate, verifiable listings       |

## 3. Product areas

### A. Public discovery

- Public catalogue of opportunities that have passed human verification.
- Search across title and summary, with advanced filters: funding type, applicant type, country,
  and (as data grows) amount range, deadline window and category.
- Clear presentation of: funding amount and currency, whether the amount is indicative,
  geographic availability, eligible applicant types, eligibility requirements, opening and closing
  dates, official application URL, source attribution, verification status and last verified date.
- No listing may appear without an official source and a recorded verification date.

### B. User workspace (milestones 2, 8)

- Personal profile and organisation profile.
- Saved opportunities with private notes.
- Eligibility information held against the user or organisation.
- Application tracking with status, internal deadlines and external references.
- A checklist built from the record's own requirements, plus the applicant's own tasks.
- Document organisation with metadata only in the database; file bytes in controlled storage.
- Notifications and reminders (the table exists; no sender is wired up yet).

CARAVAN does not submit applications on a user's behalf. A submission can only be recorded by the
applicant, with the date they submitted and the reference the provider gave them.

### C. Organisation administration (milestones 2, 9)

- Organisation management, memberships and role-based permissions.
- Application oversight across team members.
- Reviewer workflows for internal quality checks before submission.
- Organisation-level reporting.

### D. Platform administration (milestones 5, 9, 12)

- Opportunity moderation, source verification and publication control.
- User, organisation and reviewer management.
- Platform configuration and audit logs.
- Operational health and abuse reporting.

### E. AURIELA — funding intelligence (milestone 6)

- Natural-language opportunity discovery.
- Explanations of funding requirements and eligibility guidance.
- Application preparation assistance and document analysis.
- Personalised recommendations.

AURIELA must always separate verified platform facts from generated suggestions, must never
guarantee funding, must never invent requirements, and must never submit an application without
explicit authorisation. Provider credentials stay server-side.

## 4. Funding taxonomy

Grants, loans, equity funding, prizes and competitions, procurement, scholarships, fellowships,
accelerators and incubators, research funding, guarantees, subsidies and other legitimate
programmes. The taxonomy is an explicit database enum, not free text.

## 5. Geography and currency

- Nigeria is the launch market; `countries.is_launch_market` marks active markets.
- Countries belong to regions and carry an ISO 4217 currency.
- Opportunities record a currency for any published amount and never assume naira.
- Geographic scope is explicit: global, regional, national or subnational, with country and/or
  region references where applicable.

## 6. Verification and publication policy

1. Every opportunity traces to a source record (`opportunity_sources`) with a URL and source kind.
2. A CARAVAN reviewer checks the official page, eligibility text, amount and deadline.
3. Verification is recorded with method, result, reviewer and timestamp
   (`source_verifications`, `opportunities.last_verified_at`).
4. Only `verification_status = 'verified'` records with a verification date may be published. The
   database enforces this with a check constraint; the application enforces it with
   `publishBlockers`.
5. Published records display their verification status and last verified date publicly.
6. AI-generated content cannot set verification or publication status.

## 7. Commercial architecture (milestone 11)

Plan tiers: Free, Starter, Pro, Business, Enterprise, Institutional, Custom. Implemented: the
catalogue is seeded with integer minor-unit prices in NGN, `custom` is quoted, entitlements and
limits are resolved from the subscription row, invoices and payment attempts are recorded, and
checkout runs through a payment-provider contract with a Paystack adapter and a sandbox adapter.

What remains closed: live charging is refused by code, no provider is configured in development,
test or CI, there is no refund, proration, tax or dunning engine, and usage limits are enforced but
not invoiced. The interface states the real payment state on every billing surface.

Public opportunity discovery stays separate from paid administrative and workflow capabilities:
browsing, searching and reading opportunities never requires a subscription.

## 8. What CARAVAN must never do

- Fabricate opportunities, providers, users, revenue, statistics or provider connections.
- Publish AI-generated opportunity information without human verification.
- Describe an integration as connected or verified without successful real validation.
- Claim payment, email, AI or partner integrations are operational when they are not.
- Expose one organisation's private records to another by identifier manipulation.
- Store credentials in source code or ship provider keys to the browser.

## 9. Out of scope for milestone 1

Authentication flows, organisation workspace, admin console, AURIELA runtime, billing, ingestion
pipelines, analytics and the A.E. integration. The foundation must make each of these additive.

## 10. Open questions

- Which identity provider or password strategy is approved for milestone 2 (email/password,
  magic link, SSO for institutions)?
- Which object storage provider is approved for documents (affects upload limits and retention)?
- Which AI provider(s) may AURIELA use, and what data-processing terms apply?
- Which payment provider and currencies are approved for live billing? (Milestone 11 shipped with a
  Paystack adapter in sandbox only; live activation is still an open commercial decision.)
- What is the approved retention period for rejected applications and uploaded documents?
