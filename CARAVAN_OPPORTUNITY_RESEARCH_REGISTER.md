# CARAVAN — Opportunity Research Register

| Field | Value |
|---|---|
| Document | CARAVAN_OPPORTUNITY_RESEARCH_REGISTER.md |
| Research date | 2026-12-03 |
| Branch | `feat/caravan-foundation` |
| Machine-readable source | `governance/opportunity-register.json` |
| Discovery source slug | `caravan-curated-register` |
| Method | Each official page fetched by hand; wording copied from the page; no figure inferred, rounded or converted |

## 1. What this register is, and what it is not

The register is a **discovery input**, not a publication list. Importing it creates
drafts in `DISCOVERED`, each with evidence claims pointing at the paragraph the
figure or date came from. Nothing here is `VERIFIED` or `PUBLISHED`: that
requires a named reviewer to accept the source, the dates and the amount.

Status of every row after import: `DISCOVERED`, promoted to `PENDING_REVIEW`
only where the evidence gate below is satisfied.

## 2. Records imported

| # | Opportunity | Funder | Eligibility | Closes | Funding | Official source |
|---|---|---|---|---|---|---|
| 1 | Full ADOPT Grant: Round 11 | Defra / Innovate UK | England, farming, growing or forestry businesses | 2027-02-03 | share of up to £5m; project costs £50k–£200k | https://www.ukri.org/opportunity/full-adopt-grant-round-11/ |
| 2 | Increasing energy efficiency of AI systems: strand one | Innovate UK | UK-registered organisations | 2027-01-20 | £500k per project (strand budget £32m) | https://www.ukri.org/opportunity/increasing-energy-efficiency-of-ai-systems-strand-one/ |
| 3 | AI hardware: Increasing Energy Efficiency strand 2 | Innovate UK | UK-registered organisations | 2027-01-20 | not stated as a single award | https://www.ukri.org/opportunity/ai-hardware-increasing-energy-efficiency-strand-2/ |
| 4 | UKRI Translation: Proof of Concept 2027 | UKRI (AHRC-led) | UK research organisations | 2027-03-11 | up to £250k | https://www.ukri.org/opportunity/ukri-translation-proof-of-concept-2027/ |
| 5 | Engineering Biology Programme: mission hubs | UKRI | UK research organisations | 2027-03-16 | not stated as a single award | https://www.ukri.org/opportunity/engineering-biology-programme-mission-hubs/ |
| 6 | Astronomy solar and planetary small awards 2027 | STFC | UK researchers | 2027-03-09 | share of £24m | https://www.ukri.org/opportunity/astronomy-solar-and-planetary-small-awards-2027/ |
| 7 | UKRI Research on Research Security Hub | UKRI | UK research organisations | 2027-02-23 | up to £6.25m | https://www.ukri.org/opportunity/ukri-research-on-research-security-hub/ |
| 8 | UKRI R&D Missions Accelerator: Local Opportunity Lab for NEET young people | UKRI / ESRC | UK | 2027-03-03 | up to £3.9m | https://www.ukri.org/opportunity/ukri-rd-missions-accelerator-programme-local-opportunity-lab-for-neet-young-people/ |
| 9 | PTDF Annual Oil and Gas Research Grant Competition (2026 cycle) | Petroleum Technology Development Fund | Nigeria, tertiary institutions and research bodies | stated as a rule: three calendar months from first publication | not stated | https://ptdf.gov.ng/news/article-17/n9ehhv53g7ov2yitzbv3lhzk |

Nigeria-first coverage is currently one record (PTDF). The gap is recorded as
R-181; the Nigerian sources that could not be cleared are listed in §3.

## 3. Candidates researched and deliberately excluded

An excluded candidate is a finding, not a failure. Each one is recorded with the
reason so a later prompt does not repeat the work.

| Candidate | Finding | Why it is not in the register |
|---|---|---|
| NELFUND (student loans) | Portal reachable; no dated call for applications on the pages read | A loan scheme, not a time-bound opportunity; needs a scheme-level model |
| GEEP (Government Enterprise Empowerment Programme) | Portal reachable; no current call text | No closing date to evidence |
| NITDA | Site reachable, programme pages change frequently | Under review: pages read did not state dates and amounts together |
| TETFund | Reachable; circulars are PDFs behind a listing | Under review: needs a PDF-capable source, deferred |
| SMEDAN | Site refused automated retrieval | Blocked: source policy (robots/terms) not cleared |
| NEPC | Scheme retired or replaced | Blocked: no current page |
| Development Bank of Nigeria | Site unreachable during research | Blocked: transport |
| AECF | Reachable; no open call at the time of research | Nothing to import |
| Global Innovation Fund | Reachable; no application window stated | Nothing to import |
| Echoing Green | Reachable; fellowship cycle not open | Nothing to import |
| Cartier Women's Initiative | 2026 cohort announced; 2027 application not open | Nothing to import |
| Chevening | Closed for the cycle; dates belong to the next cycle | Would be stale by the time a reviewer saw it |
| Commonwealth Scholarship | Closed for the cycle | As above |
| Lagos State scholarship | Reachable; no open window | Nothing to import |
| AGRA | Reachable; no open call | Nothing to import |
| AfDB | Retrieval refused (403) | Blocked: transport/policy |
| BOI YES | Reachable; page describes the scheme, no dates | Needs scheme-level model |
| NIRSAL | Reachable; no dated call | Nothing to import |
| Nexim | Reachable; no dated call | Nothing to import |
| Find a Grant (UK) API | Endpoint returned 404 at the path tried | Blocked: API path to confirm with the publisher |

## 4. Evidence rules applied to the register

1. **A figure is copied, never computed.** Where a page says "a share of up to
   £5 million", the register stores £5,000,000 as a maximum, not as an award.
2. **No currency conversion.** A naira page stays in naira.
3. **A relative deadline is recorded as a rule, not a date.** PTDF states
   "three (3) calendar months from the first date of publication"; inventing a
   date would be fabrication, so the record carries the rule and the reviewer
   sets `closes_at`.
4. **No row without an official URL.** Every row points at the funder's own
   page, not an aggregator.
5. **Duplicate pages are allowed to collide.** The pipeline compares each
   imported row against existing records; a match is recorded as
   `pending_review` with a similarity score rather than merged automatically.

## 5. Import result (2026-12-03)

| Step | Result |
|---|---|
| `source:govern seed --slug caravan-curated-register` | source created in `discovered` with `config.importOnly = true` |
| `source:govern check` + `transition --to under_review` / `--to active` | active; terms and robots recorded as permitted (committed register file, no page fetched) |
| `discovery:run --source caravan-curated-register --import governance/opportunity-register.json --dry-run` | 9 retrieved, 9 extracted, 0 failed |
| `discovery:run … ` (live) | 9 extracted, 3 duplicate matches, 6 new drafts |
| `register:submit` | 13 of 20 drafts satisfied the evidence gate |
| `discovery:run --source caravan-curated-register` without `--import` | refused: "This source is imported from a committed file; run it with --import." |
| `source:manifest apply --confirm` | the source's decision and restrictions committed to `governance/source-governance.manifest.json` |

The import reported three candidates with a duplicate match, and four match rows
exist: ADOPT Round 11 and the Research on Research Security Hub (1000 bp) were
re-discoveries of records already drafted from the UKRI source, and both AI
hardware strands matched the strand 2 record (728 bp and 898 bp). The last one
is a false positive — strand one and strand two are separate calls — and it is
exactly the kind of pair a reviewer resolves rather than the pipeline merging.
All four stay `pending_review`, which is why the affected records are held back
from the review queue.

## 6. Evidence gate before a reviewer sees a record

`npm run register:submit` refuses to queue a draft unless it has:

- at least one cited source;
- a `provider_identity` claim and a `programme_purpose` claim;
- an availability claim (`deadline` or `opening_date`), or a closing date, or
  wording that states the deadline as a rule;
- no unresolved duplicate match.

A missing amount is a warning, not a blocker: several legitimate programmes
state a share of a fund rather than a per-award figure, and a reviewer is the
right person to choose the structure.
