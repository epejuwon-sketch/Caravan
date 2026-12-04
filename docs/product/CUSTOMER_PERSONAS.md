# Customer personas

Personas are design instruments, not market research. They encode what a segment needs the product
to do, so that requirements, data fields and interfaces can be judged against a real situation.
**No persona here is a real person, and no figure in this document is a market statistic.** Market
sizing must come from evidence, not from these profiles.

Each persona names the plan it would plausibly buy (`PRICING_STRATEGY.md`) and the requirement IDs
(`PRODUCT_REQUIREMENTS.md`) that matter most to it.

## 1. Individual applicant — the side-hustle entrepreneur

**Situation.** Runs a small venture alongside employment: food processing, fashion, a service
business. Has a business name registration but no audited accounts. Learns about opportunities from
WhatsApp groups and social media, usually after the deadline.

**Goals.** Find funding that does not require collateral; understand whether she qualifies before
spending money on documents; avoid scams.

**Constraints.** Mobile-first, intermittent data, no grant-writing experience, low tolerance for
forms that ask for information she does not have.

**What she needs from CARAVAN.** Plain eligibility language; "not stated" instead of guesses; a
document checklist she can work through over weeks; deadline reminders; a way to check that a
listing is real.

**Fails today because.** Aggregators republish expired calls; eligibility is written for lawyers;
nothing tells her what to prepare.

**Requirements.** FR-MAT-02, FR-MAT-03, FR-PRE-01, FR-PRE-07, FR-DIS-06.
**Plan.** Free, upgrading to Starter when a second application is in progress.
**Would leave if.** She applies to something CARAVAN listed and the funder has never heard of it.

## 2. Student and early-career researcher

**Situation.** Postgraduate student or early-career researcher at a Nigerian university. Needs
scholarships, fellowships and research grants, often international.

**Goals.** Find opportunities open to Nigerian applicants; understand language, visa and
institutional-endorsement requirements; meet academic references and transcript deadlines.

**Constraints.** University bureaucracy moves slowly; referees are hard to chase; deadlines cluster.

**What they need.** Filters by citizenship and residency, not just country of the institution;
checklists that distinguish "you provide" from "your institution provides"; long lead times.

**Requirements.** FR-MAT-04, FR-PRE-04, FR-APP-03, FR-DIS-11.
**Plan.** Free; occasional Starter.
**Would leave if.** The catalogue is dominated by opportunities they can never qualify for.

## 3. Startup founder

**Situation.** Pre-seed or seed founder, often technical, raising a first institutional round or
joining an accelerator. Knows the difference between equity, convertible instruments and grants, and
cares about it.

**Goals.** Accelerators and competitions with real terms; grants that do not dilute; investor
readiness; a credible application pack.

**Constraints.** Time-poor; needs data-room-quality documents; will judge the platform on the
quality of the listings, not their number.

**What they need.** Instrument type shown explicitly (equity, convertible, non-dilutive); stage and
sector filters; programme terms where stated; a document workspace that behaves like a data room.

**Requirements.** FR-MAT-04, FR-PRE-03, FR-PRE-05, FR-PRE-08, FR-APP-01.
**Plan.** Pro, moving to Business when the company has a finance lead.
**Would leave if.** CARAVAN labels an equity programme as a grant.

## 4. SME owner

**Situation.** Established business, 5–50 staff, real revenue, bank relationship, needs working
capital or expansion funding. Usually looking at loans, matching funds and supplier contracts more
than pure grants.

**Goals.** Understand total cost of capital, collateral and repayment terms; find tender and
procurement opportunities; keep compliance documents current.

**Constraints.** Loan and grant products are mixed together in the market and in most directories.

**What they need.** Loans presented as loans with terms; tender and procurement as a distinct
category; compliance document expiry tracking; organisation roles for a finance officer.

**Requirements.** FR-MAT-04, FR-PRE-04, FR-ORG-02, FR-ORG-03, FR-APP-03.
**Plan.** Business.
**Would leave if.** The platform sends them to a loan portal described as a grant.

## 5. NGO or charity leader

**Situation.** Executive director of a registered NGO with 3–20 staff, dependent on donor funding,
accountable to a board.

**Goals.** Multi-year programme funding; donor intelligence; governance documentation ready before a
call opens; reporting obligations understood before accepting.

**Constraints.** Small team; institutional donors require registration documents, audits, policies
and past-performance evidence that must be current.

**What they need.** Organisation verification; reusable governance document library with expiry
alerts; donor profiles; team access with role separation; reporting-readiness checklist.

**Requirements.** FR-ORG-04, FR-ORG-05, FR-PRE-04, FR-PRE-06, FR-PRE-05, FR-APP-06.
**Plan.** Business or Institutional.
**Would leave if.** A donor is listed as open when its call closed months ago.

## 6. Hospital and healthcare administrator

**Situation.** Administrator or finance lead at a private or public hospital seeking equipment,
infrastructure or programme funding.

**Goals.** Capital funding for equipment and facilities; health programme grants; compliance with
procurement rules when public funds are involved.

**Constraints.** Clinical and procurement approval chains; documents held by different departments;
public-sector procurement rules differ from private purchasing.

**What they need.** Healthcare classification in the profile; funding by purpose (equipment,
infrastructure, programme); procurement category separated from grants; multi-user access with
approval steps.

**Requirements.** FR-ORG-06, FR-MAT-04, FR-PRE-05, FR-APP-02.
**Plan.** Institutional.
**Would leave if.** Eligibility for public funding is stated without the procurement route.

## 7. University or research office

**Situation.** Sponsored-programs or research office managing many academics' applications.

**Goals.** A single view of calls, internal deadlines, eligibility and institutional requirements;
avoid duplicate effort; report to management.

**Constraints.** Many applicants, few administrators; institutional endorsement and cost-share rules;
audit requirements.

**What they need.** Multiple applicant profiles under one organisation; internal deadlines before
funder deadlines; exportable reporting; role-based access; an audit trail of who did what.

**Requirements.** FR-MAT-07, FR-ORG-02, FR-APP-04, FR-APP-06, FR-ADM-03.
**Plan.** Institutional.
**Would leave if.** The platform cannot show which of their academics applied to what.

## 8. Enterprise and corporate foundation

**Situation.** A large company or its foundation running a funding programme, or a CSR team that
needs to be seen to support eligible applicants.

**Goals.** Reach qualified applicants; reduce junk applications; report on reach and outcomes;
sometimes run the programme through the platform.

**Constraints.** Procurement and brand review; data-protection obligations; internal audit.

**What they need.** A verified funder profile; aggregate, anonymised outcome reporting; the option to
receive applications through CARAVAN; an API for their own systems.

**Requirements.** FR-APP-06, FR-INT-05, FR-ORG-04, FR-ADM-03.
**Plan.** Institutional, custom contract.
**Would leave if.** Applicant data leaks or their brand is associated with a fake listing.

## 9. Platform reviewer (internal operator)

**Situation.** A trained reviewer working through a queue of discovered and changed opportunities.

**Goals.** Clear evidence, fast decisions, no ambiguity about what "verified" means.

**Constraints.** Volume; repetitive pages; pressure to publish quickly; accountability for every
decision.

**What they need.** A queue sorted by risk; side-by-side source and claim; a checklist that cannot be
bypassed; a recorded reason; confidence that a decision can be defended months later.

**Requirements.** FR-VER-01…07, FR-VER-10.
**Plan.** Internal.
**Would leave if.** They are asked to verify something without evidence.

## 10. Who CARAVAN is not for (anti-personas)

- **The lead broker** who wants a list of applicants to sell services to. Not a customer.
- **The funder seeking to buy a ranking** that favours it. Verification is not for sale.
- **The scraper** who wants bulk data to republish. Access is governed by terms and an API.
- **The fraudster** posting a fake opportunity. The fraud-reporting and review path exists to remove
  it and to record the attempt.

## 11. Segment coverage check

| Segment in the brief            | Personas | Distinct experience required                              |
| ------------------------------- | -------- | --------------------------------------------------------- |
| Individuals                     | 1, 2     | Individual eligibility profile, mobile-first, low data    |
| Entrepreneurs and founders      | 1, 3     | Instrument clarity, stage and sector filters              |
| Startups                        | 3        | Equity and accelerator terms, data-room documents         |
| SMEs and established businesses | 4        | Loan terms, procurement, compliance expiry                |
| NGOs and charities              | 5        | Governance documents, donor intelligence, board reporting |
| Hospitals and healthcare        | 6        | Purpose-based funding, procurement route                  |
| Educational institutions        | 7        | Multi-applicant, institutional endorsement, reporting     |
| Large companies                 | 8        | Funder-side tools, API, anonymised reporting              |
| Other eligible organisations    | 5, 6, 7  | Organisation verification, team roles                     |

If a future feature treats all nine rows identically, it has failed this table.
