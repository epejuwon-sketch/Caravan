# Opportunity taxonomy

The catalogue must cover the 25 categories the brief names, without blurring the financial
instrument. This document defines the taxonomy, the attributes every category must carry, and the
gap between it and the schema that exists today.

## 1. Two axes, not one

A single "category" field cannot carry both _what the money is for_ and _what the money is_. CARAVAN
classifies every opportunity on two axes:

1. **Purpose** — the sector or programme the funding serves (health, education, agriculture,
   research, business growth, social impact, procurement).
2. **Instrument** — the financial or contractual form: grant, loan, equity, prize, contract, in-kind,
   technical assistance, scholarship.

The instrument decides what the platform may claim. A loan labelled a grant is a factual error and,
for the applicant, a materially misleading one.

### Instrument definitions (binding)

| Instrument                      | Definition                                   | Must display                                                   | Never display as                       |
| ------------------------------- | -------------------------------------------- | -------------------------------------------------------------- | -------------------------------------- |
| Grant                           | Non-repayable funds for a defined purpose    | Amount or structure, eligible costs, reporting                 | "funding" without saying non-repayable |
| Loan                            | Repayable capital                            | Principal, rate or rate basis, tenor, collateral, moratorium   | Grant, "free funding"                  |
| Equity investment               | Capital for ownership                        | Instrument type, stage, ticket range, dilution basis if stated | Grant, prize                           |
| Convertible / SAFE              | Investment converting later                  | Conversion basis if stated                                     | Grant                                  |
| Prize / award                   | Payment for winning a competition            | Prize amount, conditions, number of winners                    | Grant                                  |
| Scholarship                     | Support for study                            | Coverage (tuition, stipend, travel), duration, obligations     | Grant                                  |
| Contract / tender / procurement | Paid delivery of goods or services           | Scope, value or budget, eligibility to bid, procurement route  | Grant                                  |
| In-kind support                 | Goods or services, not cash                  | What is provided, estimated value if stated                    | Cash amount                            |
| Technical assistance            | Advisory or capacity support                 | Scope, duration, whether cash is included                      | Grant                                  |
| Accelerator / incubator place   | Programme participation, sometimes with cash | Cash component separately stated, equity taken if any          | Grant                                  |

Rule: if the source does not state the instrument, the record is not verifiable. "Other" is a last
resort and requires a reviewer note.

## 2. The 25 categories

`Type` refers to the existing `opportunity_type` enum. Where the category has no enum value, the gap
is named in §4.

| #   | Category                         | Purpose axis         | Instrument(s)              | Primary applicants             | Type today                   | Coverage   |
| --- | -------------------------------- | -------------------- | -------------------------- | ------------------------------ | ---------------------------- | ---------- |
| 1   | Government grants                | Public funding       | Grant                      | All                            | `grant`                      | Enum ready |
| 2   | Private-sector grants            | Corporate/foundation | Grant                      | All                            | `grant`                      | Enum ready |
| 3   | Startup funding                  | Venture              | Equity, convertible, grant | Startups                       | `equity_investment`, `grant` | Enum ready |
| 4   | SME funding                      | Growth capital       | Loan, grant, matching      | SMEs                           | `loan`, `grant`              | Enum ready |
| 5   | Business expansion funding       | Growth capital       | Loan, grant, equity        | SMEs, corporates               | `loan`, `grant`              | Enum ready |
| 6   | Research grants                  | Research             | Grant                      | Researchers, universities      | `grant`                      | Enum ready |
| 7   | Healthcare funding               | Health               | Grant, loan, equipment     | Hospitals, clinics             | `grant`, `equipment_support` | Enum ready |
| 8   | Educational funding              | Education            | Grant, scholarship         | Schools, universities          | `grant`, `scholarship`       | Enum ready |
| 9   | NGO funding                      | Civil society        | Grant                      | NGOs, charities                | `grant`                      | Enum ready |
| 10  | Social impact funding            | Impact               | Grant, blended             | Social enterprises             | `grant`                      | Enum ready |
| 11  | Agricultural funding             | Agriculture          | Grant, loan, input support | Farmers, agribusiness          | `grant`, `loan`              | Enum ready |
| 12  | Technology funding               | Digital              | Grant, equity, prize       | Tech companies                 | `grant`, `equity_investment` | Enum ready |
| 13  | Innovation programmes            | Innovation           | Grant, programme, prize    | Innovators, startups           | `support_programme`, `prize` | Enum ready |
| 14  | Fellowships                      | Talent               | Stipend/programme          | Individuals                    | `fellowship`                 | Enum ready |
| 15  | Scholarships                     | Education            | Scholarship                | Students                       | `scholarship`                | Enum ready |
| 16  | Competitions                     | Challenge            | Prize                      | All                            | `competition`, `prize`       | Enum ready |
| 17  | Business accelerators            | Venture support      | Programme + cash + equity  | Startups                       | `accelerator`                | Enum ready |
| 18  | Incubators                       | Venture support      | Programme + in-kind        | Startups                       | `incubator`                  | Enum ready |
| 19  | Tenders                          | Procurement          | Contract                   | Businesses, institutions       | **none**                     | **Gap**    |
| 20  | Procurement contracts            | Procurement          | Contract                   | Suppliers, contractors         | **none**                     | **Gap**    |
| 21  | Development programmes           | Development          | Grant, TA, blended         | NGOs, institutions, government | `support_programme`          | Partial    |
| 22  | International funding programmes | Development          | Grant, TA                  | All                            | `grant`, `support_programme` | Enum ready |
| 23  | Corporate funding initiatives    | Corporate            | Grant, prize, in-kind      | All                            | `grant`, `award`             | Enum ready |
| 24  | Investment opportunities         | Venture              | Equity, debt               | Startups, SMEs                 | `equity_investment`, `loan`  | Enum ready |
| 25  | Other legitimate opportunities   | —                    | Any                        | Any                            | `other`                      | Enum ready |

## 3. Category profiles

Each family below carries the eight attributes the brief requires. Individual categories inside a
family differ in detail, which is the reviewer's job; the family defines what must be recorded.

### 3.1 Public and government grants (categories 1, 21, 22)

| Attribute               | Requirement                                                                                               |
| ----------------------- | --------------------------------------------------------------------------------------------------------- |
| Target applicant        | Individuals, businesses, NGOs, institutions, as stated by the programme                                   |
| Eligibility             | Citizenship/residency, entity registration, sector, size, co-funding; must be quoted from the call        |
| Required documents      | Registration certificate, tax clearance, bank details, project proposal, budget, audits depending on size |
| Funding structure       | Grant; amount or range; eligible cost categories; co-funding rules                                        |
| Application process     | Portal or email; deadline with timezone; evaluation criteria if stated                                    |
| Geographic restrictions | Country and subnational scope; applicant location versus project location                                 |
| Lifecycle               | Announcement, opening, closing, evaluation, award; each date only if stated                               |
| Verification emphasis   | Programme identity and the current call page; availability; the deadline in the correct timezone          |

### 3.2 Private, corporate and foundation funding (2, 23)

| Attribute               | Requirement                                                                   |
| ----------------------- | ----------------------------------------------------------------------------- |
| Target applicant        | Usually organisations; some accept individuals                                |
| Eligibility             | Often by invitation, geography or thematic focus; must not be inferred        |
| Required documents      | Concept note first, then full proposal; organisation registration; references |
| Funding structure       | Grant or prize; multi-year where stated                                       |
| Application process     | Letter of inquiry, then invited proposal; open calls where stated             |
| Geographic restrictions | Funder's stated geography, which is often narrower than its headquarters      |
| Lifecycle               | Rolling or annual cycle                                                       |
| Verification emphasis   | Funder identity, programme purpose, whether the call is currently open        |

### 3.3 Business finance (3, 4, 5, 12, 17, 18, 24)

| Attribute               | Requirement                                                                              |
| ----------------------- | ---------------------------------------------------------------------------------------- |
| Target applicant        | Startups, SMEs, corporates                                                               |
| Eligibility             | Stage, revenue, years trading, sector, ownership (e.g. women-led), collateral            |
| Required documents      | Business plan, financial statements, bank statements, cap table for equity, registration |
| Funding structure       | Loan terms, equity terms, convertible terms, or blended; never flattened to "grant"      |
| Application process     | Application, due diligence, credit or investment committee                               |
| Geographic restrictions | Registration jurisdiction and operating market                                           |
| Lifecycle               | Rolling or cohort-based                                                                  |
| Verification emphasis   | Instrument, amount, rate or dilution basis, and whether the programme is open            |

### 3.4 Research, education and talent (6, 8, 14, 15, 16)

| Attribute               | Requirement                                                                            |
| ----------------------- | -------------------------------------------------------------------------------------- |
| Target applicant        | Students, researchers, institutions                                                    |
| Eligibility             | Citizenship, institution, degree stage, discipline, age limits, nomination             |
| Required documents      | Transcripts, references, research proposal, ethics approval, institutional endorsement |
| Funding structure       | Tuition, stipend, research costs, travel; duration                                     |
| Application process     | Portal, nomination, interview stages                                                   |
| Geographic restrictions | Applicant nationality versus host institution country                                  |
| Lifecycle               | Annual cycle, cohort dates                                                             |
| Verification emphasis   | Eligibility wording, closing date with timezone, institutional requirement             |

### 3.5 Civil society and development (9, 10, 11, 13, 21)

| Attribute               | Requirement                                                                                        |
| ----------------------- | -------------------------------------------------------------------------------------------------- |
| Target applicant        | NGOs, charities, social enterprises, cooperatives, community organisations                         |
| Eligibility             | Registration, years operating, thematic area, beneficiary geography, audit history                 |
| Required documents      | Registration, constitution, board list, audits, policies (safeguarding, finance), past performance |
| Funding structure       | Grant, often restricted; co-funding or matching where stated                                       |
| Application process     | Concept note, full proposal, due diligence, sometimes site visit                                   |
| Geographic restrictions | Beneficiary country and region; implementer registration                                           |
| Lifecycle               | Call-based with defined windows                                                                    |
| Verification emphasis   | Donor identity, programme purpose, whether the call is open, reporting obligations                 |

### 3.6 Procurement and contracts (19, 20)

| Attribute               | Requirement                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------- |
| Target applicant        | Registered suppliers, contractors, consultancies                                            |
| Eligibility             | Registration on the buyer's supplier list, tax compliance, technical capacity, bid security |
| Required documents      | Company registration, tax clearance, bid security, technical and financial proposals        |
| Funding structure       | Contract value or budget ceiling; payment terms                                             |
| Application process     | Tender notice, pre-qualification, bid submission, evaluation, award                         |
| Geographic restrictions | Buyer's jurisdiction, sometimes local-content rules                                         |
| Lifecycle               | Notice, clarification, submission deadline, evaluation, award                               |
| Verification emphasis   | Buyer identity, tender reference, submission deadline, procurement route                    |

Procurement is not grant funding. It is included because SME users need it, but it must never be
presented as a grant, and public procurement carries its own rules.

### 3.7 Healthcare-specific overlay (7)

In addition to the family attributes, a healthcare opportunity records: facility level, ownership
(public, private, mission), clinical area, and whether the funding is capital (equipment,
infrastructure) or programme. Public funding records the procurement route.

## 4. Gaps between this taxonomy and the schema

| Gap                                                          | Effect                                                                               | Fix                               |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------ | --------------------------------- |
| No `tender` or `procurement` value in `opportunity_type`     | Categories 19 and 20 cannot be represented honestly                                  | Migration adding values (P09/P10) |
| No distinct research or healthcare category                  | Sector is captured separately; acceptable, but the public filter needs sector facets | P09 search                        |
| No `contract` instrument in `funding_structure`              | Procurement would be mislabelled as `other`                                          | Migration adding `contract`       |
| No explicit "equity taken" field                             | Accelerators that take equity cannot state it structurally                           | P10 schema addition               |
| No `application_fee` field                                   | Some legitimate programmes charge a fee; hiding it misleads applicants               | P10, with fraud rules             |
| No structured "evaluation criteria"                          | Applicants cannot prepare against criteria                                           | P10                               |
| No instrument-specific term fields (rate, tenor, collateral) | Loans cannot be described properly                                                   | P10                               |

Until these migrations exist, a tender or loan-like record must not be published under a misleading
type. The reviewer refuses it rather than mislabelling it.

## 5. Category × applicant matrix

Which categories are legitimately open to which applicant classes. A blank cell means "only if the
call says so", not "no".

| Category family           | Individual | Startup | SME  | NGO  | Hospital | University | Corporate |
| ------------------------- | ---------- | ------- | ---- | ---- | -------- | ---------- | --------- |
| Government grants         | yes        | yes     | yes  | yes  | yes      | yes        | yes       |
| Private/foundation        | some       | some    | some | yes  | some     | some       | some      |
| Business finance          | some       | yes     | yes  | no   | some     | no         | yes       |
| Research/education        | yes        | no      | no   | no   | some     | yes        | no        |
| Civil society/development | no         | some    | some | yes  | some     | some       | some      |
| Procurement               | some       | some    | yes  | some | yes      | some       | yes       |

The matrix is guidance for reviewers, not an eligibility rule. Only the funder's stated criteria
create eligibility.
