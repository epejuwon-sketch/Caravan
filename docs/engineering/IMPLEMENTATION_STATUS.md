# Implementation status

Last updated: Prompt 02, branch `feat/caravan-foundation`, 2026-12-03.

> **Historical snapshot — do not read this as current.** It records the Prompt 02 position and
> several rows below are now wrong (accounts, invitations, admin, applications and discovery all
> shipped afterwards). The authoritative current register is `CARAVAN_CAPABILITY_REGISTER.md`,
> with evidence in `CARAVAN_VERIFICATION_LEDGER.md`.

Status vocabulary is defined in [`DEVELOPMENT_STANDARDS.md`](DEVELOPMENT_STANDARDS.md) §9.
**Nothing in this repository is `VERIFIED`**: there is no deployed environment. `TESTED` means the
automated suites exercise the behaviour, including refusal paths, and the output was recorded.

The per-capability register with 151 rows and per-claim evidence is
`CARAVAN_CAPABILITY_REGISTER.md`; the evidence ledger is `CARAVAN_VERIFICATION_LEDGER.md`. This
document is the prompt-level summary.

## 1. Foundation (this prompt)

| Capability                                   | Status                              | Evidence                                                            |
| -------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------- |
| Repository baseline recorded                 | IMPLEMENTED                         | `docs/engineering/REPOSITORY_BASELINE.md`; commands in the tables   |
| Technology decisions recorded                | IMPLEMENTED                         | `docs/architecture/TECHNOLOGY_DECISIONS.md`                         |
| System architecture documented, with diagram | IMPLEMENTED                         | `docs/architecture/SYSTEM_ARCHITECTURE.md`                          |
| Opportunity data governance documented       | IMPLEMENTED                         | `docs/architecture/OPPORTUNITY_DATA_GOVERNANCE.md`                  |
| Security policy                              | IMPLEMENTED                         | `docs/security/SECURITY_POLICY.md`                                  |
| Product vision                               | IMPLEMENTED                         | `docs/product/PRODUCT_VISION.md`                                    |
| Development standards                        | IMPLEMENTED                         | `docs/engineering/DEVELOPMENT_STANDARDS.md`                         |
| Deployment strategy                          | IMPLEMENTED (document only)         | `docs/operations/DEPLOYMENT_STRATEGY.md`                            |
| Environment template complete                | IMPLEMENTED                         | `.env.example`; every `env-spec` key present                        |
| CI workflows valid                           | IMPLEMENTED, not executed on GitHub | `.github/workflows/ci.yml`, `security.yml`; YAML parsed by Prettier |

## 2. Platform capabilities

| Capability                                                    | Status | Notes                                                |
| ------------------------------------------------------------- | ------ | ---------------------------------------------------- |
| Application shell, routing, error boundaries                  | TESTED | 302 unit and 47 browser tests                        |
| Environment contract and readiness reporting                  | TESTED | Missing variable reported by name, never by value    |
| PostgreSQL schema and migrations                              | TESTED | 11 migrations re-applied from zero in the db suite   |
| Reference seed (currencies, countries, regions, vocabularies) | TESTED | Idempotent, refuses production without a flag        |
| Public website and content model                              | TESTED | Seven pathways, legal drafts, SEO, sitemap, OG image |
| Public opportunity catalogue                                  | TESTED | Published-only reads, honest empty state             |
| Registration, verification, sign-in, reset, lockout           | TESTED | Outbox mail only; no provider                        |
| Sessions, revocation, idle expiry                             | TESTED | Checked on every request                             |
| Organisation roles and membership                             | TESTED | No UI, no invitations                                |
| Account profile and own-document listing                      | TESTED | No upload                                            |
| Opportunity registry with provenance                          | TESTED | No production data                                   |
| Discovery (sources, retrieval, parsers, extraction, dedupe)   | TESTED | Disabled by default; never fetched a real page       |
| Curated CSV/JSON import                                       | TESTED | Draft-only                                           |
| Human review, evidence, verification, lifecycle               | TESTED | Reviewer provisioning is CLI-only                    |
| Health and readiness endpoints                                | TESTED |                                                      |
| Structured logging with redaction                             | TESTED |                                                      |
| Security headers and CSP                                      | TESTED | Nonce per request                                    |

## 2a. Specified in Prompt 02, not implemented

Prompt 02 produced the product and business specification. Nothing below exists in code; each row
points at the document that specifies it and the stage that would build it.

| Specified capability                                   | Specification                                       | Stage       | Status          |
| ------------------------------------------------------ | --------------------------------------------------- | ----------- | --------------- |
| Eligibility profiles and four-outcome assessment       | `docs/product/PRODUCT_REQUIREMENTS.md` FR-MAT-01…08 | M1 / P10    | NOT_IMPLEMENTED |
| Weighted search with facets                            | FR-DIS, `PRODUCT_ROADMAP.md` M1                     | M1 / P09    | NOT_IMPLEMENTED |
| Tender and procurement opportunity types               | `docs/product/OPPORTUNITY_TAXONOMY.md` §4           | M1 / P09    | NOT_IMPLEMENTED |
| Organisation invitations and verification workflow     | FR-ORG-03…06                                        | M1 / P10    | NOT_IMPLEMENTED |
| Document library with versions, expiry and signed URLs | FR-PRE-01…09                                        | M2 / P11    | NOT_IMPLEMENTED |
| Application workspaces and stage tracking              | FR-APP-01…04                                        | M2 / P11    | NOT_IMPLEMENTED |
| Notifications, reminders and saved-search alerts       | FR-INT-01                                           | M2 / P12    | NOT_IMPLEMENTED |
| Plans, entitlements and subscription state             | FR-COM-01…03                                        | M3 / P13    | NOT_IMPLEMENTED |
| Sandbox payment adapters with verified webhooks        | FR-COM-04…06                                        | M3 / P14    | NOT_IMPLEMENTED |
| Admin console with separated duties                    | FR-ADM-01…06                                        | M4 / P15    | NOT_IMPLEMENTED |
| Two-person approval for high-risk changes              | `COMPLETE_SYSTEM_SPECIFICATION.md` §5.1             | M4 / P15    | NOT_IMPLEMENTED |
| Fraud reporting and triage                             | FR-VER-09                                           | M4 / P15    | NOT_IMPLEMENTED |
| Consent-gated analytics                                | NFR-06, M5 / P16                                    | M5 / P16    | NOT_IMPLEMENTED |
| Data export, erasure, retention enforcement, MFA       | M5 / P17                                            | M5 / P17    | NOT_IMPLEMENTED |
| Scheduler, error tracking, alerting                    | M6 / P18                                            | M6 / P18    | NOT_IMPLEMENTED |
| Country profiles and launch-state gating               | `GLOBAL_EXPANSION_STRATEGY.md` §2                   | M9 / P20    | NOT_IMPLEMENTED |
| AI assistance of any kind                              | `COMPLETE_SYSTEM_SPECIFICATION.md` §8               | Post-launch | NOT_IMPLEMENTED |
| ULTRON integration                                     | `COMPLETE_SYSTEM_SPECIFICATION.md` §9               | Post-launch | NOT_IMPLEMENTED |
| Public API v1                                          | §3.2                                                | Post-launch | NOT_IMPLEMENTED |

A specification is not a capability. None of the rows above may be described as available, and no
interface may imply it exists.

## 3. Not implemented

| Capability                                                | Status                | Blocker or stage                                                |
| --------------------------------------------------------- | --------------------- | --------------------------------------------------------------- |
| Deployment of any kind                                    | NOT_IMPLEMENTED       | Owner decision: provider, region, budget (P21)                  |
| Search ranking and facets                                 | NOT_IMPLEMENTED       | P09                                                             |
| Eligibility matching                                      | NOT_IMPLEMENTED       | P10                                                             |
| Application tracker                                       | NOT_IMPLEMENTED       | P11                                                             |
| Document upload and storage                               | NOT_IMPLEMENTED       | P11; needs a storage provider                                   |
| Notifications and reminders                               | NOT_IMPLEMENTED       | P12; needs an email provider                                    |
| Plans, entitlements, subscriptions                        | NOT_IMPLEMENTED       | P13                                                             |
| Payment integration                                       | NOT_IMPLEMENTED       | P14; sandbox only                                               |
| Admin console                                             | NOT_IMPLEMENTED       | P15                                                             |
| Marketing analytics and consent                           | NOT_IMPLEMENTED       | P16                                                             |
| MFA, SSO, data export, erasure, retention enforcement     | NOT_IMPLEMENTED       | P17                                                             |
| Scheduler and observability backend                       | NOT_IMPLEMENTED       | P18                                                             |
| Frontend consolidation, responsive and accessibility pass | NOT_IMPLEMENTED       | P19                                                             |
| AI extraction with evidence-checked claims and budgets    | PARTIALLY_IMPLEMENTED | P19.3a: implemented and tested, no live call yet                |
| Abuja and UK/London expansion                             | NOT_IMPLEMENTED       | P20                                                             |
| Live AI calls (quality, latency, cost measured)           | BLOCKED               | No `GEMINI_API_KEY`; the path reports `NOT_CONFIGURED` (P19.3a) |

## 4. Blocked

| Item                                      | Blocker                                                               |
| ----------------------------------------- | --------------------------------------------------------------------- |
| Live opportunity data                     | No source registered, no owner sign-off to crawl, no reviewer staffed |
| Transactional email                       | No provider account or sender domain                                  |
| Payments                                  | No merchant account, no legal/tax review, no approved pricing         |
| Object storage                            | No provider account                                                   |
| Deployment                                | No hosting account, domain, or region/data-residency decision         |
| Partner ingestion                         | No partner agreement                                                  |
| Freebuff programme                        | Specification not supplied                                            |
| Repository permissions and Actions status | GitHub API token unavailable to this session (`401`)                  |

## 5. Open product decisions

These are recorded because the code currently implements one answer and the owner may want another.

1. **Waivable checklist items.** Funder identity, programme identity and availability cannot be
   waived; funding, eligibility, dates and application can, with a written reason. Should a record
   be verifiable without a stated amount or deadline?
2. **Single-approver publication.** One reviewer with the publish permission can publish. Is a
   second approver required for certain tiers or countries?
3. **`partially_verified` state.** The brief lists it; the schema does not have it. Add it, or keep
   verification binary and expose item-level state?
4. **Pricing.** Free, $19, $49, $99, $249 and custom are placeholders, not approved.
5. **Hosting region.** Nigeria, EU or UK residency changes latency, cost and transfer obligations.
6. **Reviewer staffing.** Who reviews, how many hours per week, and what service level?
7. **Approval policy.** Two-person approval for high-risk changes is recommended
   (`docs/architecture/COMPLETE_SYSTEM_SPECIFICATION.md` §5.1); current behaviour is single-approver
   and unchanged.
8. **Pricing.** Six tiers proposed in `docs/product/PRICING_STRATEGY.md`; all prices await approval.
9. **ULTRON.** Whether the integration is wanted at all, and for which data.

## 6. Verification runs in this prompt

Executed on 2026-12-03 in the working clone, against a locally installed PostgreSQL 17.12 (no
server existed in the environment at the start of the prompt) and a freshly installed Playwright
Chromium. These are environment setups, not repository changes.

| Check                            | Command                                          | Result                                 |
| -------------------------------- | ------------------------------------------------ | -------------------------------------- |
| Migrations from a fresh database | `npm run db:migrate`, `npm run db:status`        | applied 11 / expected 11, `UP_TO_DATE` |
| Formatting                       | `npm run format:check`                           | clean                                  |
| Linting                          | `npm run lint`                                   | clean                                  |
| Types                            | `npm run typecheck`                              | clean                                  |
| Unit suite                       | `npm run test:unit`                              | 302 passed, 26 files                   |
| Database suite                   | `npm run test:db`                                | 251 passed, 18 files                   |
| Production build                 | `npm run build`                                  | succeeded                              |
| Browser suite                    | `npx playwright test`                            | 47 passed                              |
| Workflow YAML parses             | `npx prettier --check .github/workflows/*.yml`   | clean                                  |
| Env template covers the contract | `comm` of `env-spec` keys against `.env.example` | no missing key                         |

CI has still never run on GitHub. Local success is not deployment evidence, and nothing here is
`VERIFIED`.

## 7. How to read this document

- A row is only as good as its evidence column. If a command is not recorded, the status is a claim.
- `TESTED` can regress; the CI workflow is the guard, and it has never run on GitHub.
- When a capability changes, this file, `CARAVAN_CAPABILITY_REGISTER.md` and
  `CARAVAN_VERIFICATION_LEDGER.md` are updated in the same commit.
