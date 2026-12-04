# Prompt 02 report — global product strategy and system specification

Date: 3 December 2026. Branch: `feat/caravan-foundation`. Base commit: `fb66963`.

## 1. Repository verification (done before any change)

| Check                      | Command                                                                            | Result                          |
| -------------------------- | ---------------------------------------------------------------------------------- | ------------------------------- |
| Branch                     | `git branch --show-current`                                                        | `feat/caravan-foundation`       |
| Foundation commit exists   | `git cat-file -t fb66963`                                                          | `commit`                        |
| HEAD at start              | `git log --oneline -3`                                                             | `fb66963`, `92a9ccc`, `b018817` |
| Working tree at start      | `git status --short`                                                               | clean                           |
| Prompt 01 docs present     | `ls docs/product docs/architecture docs/engineering docs/operations docs/security` | all present                     |
| Application code untouched | `git diff --stat fb66963 -- src scripts drizzle tests`                             | no changes                      |

The expected branch and commit were found. No discrepancy to report.

## 2. What was produced

Twelve new documents and three updates. Documentation only; no application code, schema, migration,
route or test was changed.

### Created

| File                                                 | Contents                                                                                                                                                               |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/product/PRODUCT_REQUIREMENTS.md`               | Value chain, 60+ numbered requirements with status and traceability, non-functional targets, out-of-scope                                                              |
| `docs/product/CUSTOMER_PERSONAS.md`                  | Nine personas across the applicant segments, plus anti-personas and a segment-coverage check                                                                           |
| `docs/product/USER_JOURNEYS.md`                      | Five applicant journeys plus the existing reviewer journey, with system responsibilities, validation and failure conditions                                            |
| `docs/product/OPPORTUNITY_TAXONOMY.md`               | 25 categories, ten instrument definitions, six category profiles, schema gaps                                                                                          |
| `docs/product/COMPETITIVE_LANDSCAPE.md`              | Nine cited sources read on the day, competitor analysis, positioning, explicit non-claims                                                                              |
| `docs/product/BUSINESS_MODEL.md`                     | Cost structure, twelve revenue streams evaluated, recommended model, moats, failure modes                                                                              |
| `docs/product/PRICING_STRATEGY.md`                   | Six tiers, entitlements, upgrade triggers, margin logic, discounting policy, validation plan — **prices unapproved**                                                   |
| `docs/product/GLOBAL_EXPANSION_STRATEGY.md`          | Country configuration model, four phases, per-country requirements, launch gates                                                                                       |
| `docs/product/PRODUCT_ROADMAP.md`                    | Milestones M1–M10 with dependencies, acceptance criteria and metrics; mapping to repository stages P09–P21                                                             |
| `docs/product/SUCCESS_METRICS.md`                    | Metric definitions and formulas, all current values "no data", anti-metrics                                                                                            |
| `docs/architecture/COMPLETE_SYSTEM_SPECIFICATION.md` | Modules, data additions, API surface, permission matrix, separation of duties, approval policy, payment lifecycle, AI capabilities, ULTRON integration, jobs, adapters |
| `docs/engineering/PROMPT_02_REPORT.md`               | This report                                                                                                                                                            |

### Updated

| File                                        | Change                                                                                                                                                    |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/engineering/IMPLEMENTATION_STATUS.md` | New §2a: 19 specified-but-not-implemented capabilities with their stage; three new open decisions                                                         |
| `docs/product/PRODUCT_VISION.md`            | Links to the specification set; pricing paragraph now points to the recommendation and keeps "unapproved" explicit; stage plan reflects P01/P02 delivered |
| `README.md`                                 | Product vision section; eleven new documentation entries                                                                                                  |

## 3. Key decisions taken

1. **The catalogue stays free.** Evidence from `COMPETITIVE_LANDSCAPE.md` (free government portals,
   a $199/year NGO library) shows discovery is commoditised. Paid tiers sell workflow.
2. **Six tiers, not seven.** Free, Starter, Pro, Business, Enterprise, Institutional. "Custom" is the
   contracting mechanism for the top two, not a separate product.
3. **Prices refined, not replaced.** The earlier $19/$49/$99/$249 map to Pro/Business/Enterprise/
   Institutional floor, with a new $9-class Starter tier. All remain unapproved.
4. **Two-person approval recommended, not implemented.** Current single-approver publication is
   unchanged, as instructed. The recommendation is risk-tiered (R0–R3) in the system specification.
5. **No admin super-role.** Four separated staff duties: technical, financial, review leadership,
   support.
6. **Instruments are first-class.** A loan, an equity investment and a tender cannot be published as
   a grant; the taxonomy defines the required disclosure for each.
7. **No AI authority.** AI may suggest, explain and draft; it may never satisfy a checklist item,
   move a status or publish.
8. **ULTRON is specified, not built.** Scoped credentials, explicit consent, no document access.

## 4. Contradiction check

| Potential conflict                                                | Resolution                                                                                                          |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Prompt 01 said "$19/$49/$99/$249 + custom"                        | Refined into six tiers with an explicit note; no figure contradicted                                                |
| Prompt 01 said five programme documents; Prompt 02 adds twelve    | Programme documents remain the audit trail; `docs/product/*` is the specification set, cross-linked                 |
| Repository roadmap uses P02–P21; owner programme uses 01–10       | Both numbering systems are defined in `PRODUCT_ROADMAP.md` §1 and mapped; the 03–10 mapping is marked as a proposal |
| `PRODUCT_VISION.md` stage plan vs `PRODUCT_ROADMAP.md` milestones | Vision now points to the roadmap and uses the same stage names                                                      |
| Approval policy recommendation vs current code                    | Recommendation is explicitly not implemented; `IMPLEMENTATION_STATUS.md` records the current behaviour              |
| Existing checklist documentation vs code                          | Corrected in Prompt 01; unchanged here                                                                              |

## 5. Checks performed

| Check                      | Command                                                | Result                                   |
| -------------------------- | ------------------------------------------------------ | ---------------------------------------- |
| Formatting                 | `npm run format:check`                                 | pass                                     |
| Linting                    | `npm run lint`                                         | pass                                     |
| Types                      | `npm run typecheck`                                    | pass                                     |
| Unit tests                 | `npm run test:unit`                                    | 302 passed                               |
| Database tests             | `npm run test:db`                                      | 251 passed                               |
| Production build           | `npm run build`                                        | succeeded                                |
| Application code unchanged | `git diff --stat fb66963 -- src scripts drizzle tests` | empty                                    |
| No secrets added           | `git diff fb66963 -- . ':!docs'`                       | only README/status edits, no credentials |
| Markdown formatting        | `npx prettier --check 'docs/**/*.md' README.md`        | pass                                     |

## 6. Blockers and unverified items

| Item                                      | Status                | Why                                                                                    |
| ----------------------------------------- | --------------------- | -------------------------------------------------------------------------------------- |
| Devex pricing                             | Not verified          | `https://www.devex.com/en/pricing` returned 404                                        |
| GrantStation pricing                      | Secondary source only | Vendor membership page returned 404; third-party trackers disagree by channel and date |
| Paystack and Flutterwave fee schedules    | Not quoted            | Pricing pages render fees dynamically; no stable percentage could be captured          |
| Market size, share, competitor revenue    | Not asserted          | No primary source; deliberately excluded                                               |
| Nigerian willingness to pay               | Untested              | Requires real offers; validation plan in `PRICING_STRATEGY.md` §9                      |
| Freebuff programme specification          | Not supplied          | Nothing specified beyond "expected"; cannot design against an absent document          |
| Repository permissions and Actions status | Blocked               | GitHub API token returns 401 in this environment                                       |

## 7. Owner decisions required

1. Approve or reject the six-tier structure and the proposed prices.
2. Approve the pricing principle that the catalogue stays free.
3. Decide the approval policy: keep single-approver publication, or adopt R0–R3 with two-person
   approval for high-risk changes.
4. Decide whether `partially_verified` becomes a record state.
5. Decide hosting region and data residency (blocks deployment, not specification).
6. Decide whether funder-side application intake is in scope before launch.
7. Confirm the mapping of owner prompts 03–10 to repository stages P09–P21.
8. Supply the Freebuff programme specification if it is to be part of the product.
9. Decide whether ULTRON integration is wanted at all.

## 8. What Prompt 03 should build

The first implementation milestone is **M1 — verified Nigerian catalogue**, and the smallest
defensible slice of it is:

1. `opportunity_type` values `tender` and `procurement`, and `funding_structure` value `contract`,
   via a reviewed migration with tests.
2. Weighted full-text search with facets on the existing catalogue.
3. Eligibility profile capture for individuals and organisations.
4. Four-outcome assessment with stored reasons and profile version.

Nothing in this slice requires a payment provider, an email provider or object storage, which is why
it can start immediately.

## 9. Statement of integrity

No opportunity record, funder, customer, revenue figure or market statistic was invented in this
prompt. Every competitor claim is cited to a page read on 3 December 2026 or labelled as a
third-party report. Every price is labelled as a recommendation. No application behaviour, database
schema, migration or test was modified.
