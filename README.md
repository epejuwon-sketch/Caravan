# CARAVAN

Funding and opportunity infrastructure for Nigeria, architected for global expansion.

CARAVAN helps individuals, entrepreneurs, startups, SMEs, NGOs, hospitals, universities,
government institutions and funding providers discover, understand, qualify for, organise and
pursue legitimate funding opportunities — grants, loans, equity, prizes, procurement,
scholarships, fellowships, accelerators, research funding, guarantees and subsidies.

The platform never invents opportunities, never publishes an unverified record, and never claims
an integration or metric that does not exist.

---

## Current status

All 15 CARAVAN milestones are complete. The release audit, its evidence and the remaining external
dependencies are recorded in [docs/RELEASE_READINESS.md](docs/RELEASE_READINESS.md).

The OLAJI security-intelligence programme is in progress: milestones 1 to 8 of 8 are complete —
the risk-event foundation, the investigation workflow, operational alerting and escalation,
behavioural baselines and rule governance, outbound notification channels with on-call escalation,
cross-case intelligence with investigation SLAs, controlled response and recovery, and the
organisation-facing security console with tenant isolation. All of it is described in [docs/OLAJI.md](docs/OLAJI.md). OLAJI does not restrict
accounts, does not use AI to judge anyone, and claims no capability it does not implement: an
outbound channel is reported as verified only after a provider accepted a test delivery.

What exists today:

| Area                                                | State                                                                                                                                                                                                     |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public discovery catalogue (verified records only)  | Implemented, reads from PostgreSQL                                                                                                                                                                        |
| Full-text search, 13 filters, 6 sort orders, paging | Implemented over a generated `tsvector` + GIN index; shareable URLs                                                                                                                                       |
| Opportunity detail with source attribution          | Implemented, with an explicit "not stated in this record" panel                                                                                                                                           |
| Domain model (53 tables) and migrations             | Implemented and tested; a fresh database applies every migration in one transaction                                                                                                                       |
| Permission model and organisation isolation guards  | Implemented and tested                                                                                                                                                                                    |
| Accounts, sessions, email verification, reset       | Implemented; email delivery is **not configured** yet                                                                                                                                                     |
| Organisations, memberships, invitations, roles      | Implemented                                                                                                                                                                                               |
| Platform-role administration                        | Implemented for platform roles only                                                                                                                                                                       |
| Funding intelligence model and lifecycle            | Implemented: 17 funding types, structured eligibility, draft → review → published → withdrawn/expired                                                                                                     |
| Staff opportunity queue and editor                  | Implemented at `/admin/opportunities` (staff only)                                                                                                                                                        |
| Source registry and verification records            | Implemented at `/admin/sources` (staff only)                                                                                                                                                              |
| Source retrieval and record extraction              | Implemented: JSON feeds, RSS/Atom and HTML pages; no scraping of disallowed hosts                                                                                                                         |
| Ingestion review queue and import to draft          | Implemented at `/admin/ingestion` (staff only); nothing is published without review                                                                                                                       |
| Taxonomy management                                 | Implemented at `/admin/taxonomy` (categories, funding types)                                                                                                                                              |
| AURIELA funding intelligence                        | Implemented: natural-language search, deterministic eligibility recommendations and grounded answers over verified records; **no provider configured in this environment, so answers are catalogue-only** |
| Applicant profiles (personal and organisation)      | Implemented at `/profile` and `/organisations/[slug]/profile`; private to their scope                                                                                                                     |
| Eligibility matching and recommendations            | Implemented at `/matches`: per-requirement verdicts, coverage score, honest unknowns, opt-in conflicts                                                                                                    |
| Saved matches                                       | Implemented; stored per profile and opportunity, audited                                                                                                                                                  |
| AURIELA match explanations                          | Implemented: explains the stored evaluation without recalculating it; needs a configured provider                                                                                                         |
| Application workspace                               | Implemented at `/workspace`: applications, checklists from the record's requirements, deadlines, status history                                                                                           |
| Document uploads                                    | Implemented: validated by content signature, stored outside `public/`, private downloads; **no malware scanner configured**                                                                               |
| Submission recording                                | Implemented as the applicant's own record; **CARAVAN never submits an application** and says so                                                                                                           |
| Notifications and deadline reminders                | Implemented at `/notifications`: in-app rows, unread counts, reminders derived from the workspace; **no email or push sender**                                                                            |
| Organisation reviews and reviewer workflow          | Implemented at `/organisations/[slug]/reviews`: assignment, criteria, decisions, applicant messages, platform oversight                                                                                   |
| Administration console                              | Implemented at `/admin`: roles, organisations, reviews, providers, sources, taxonomy, ingestion, opportunities; every action audited                                                                      |
| Funding-provider portal                             | Implemented at `/provider`: claim and verification, programmes, applicant queue, decisions, internal notes, partner grants                                                                                |
| Partner read-only access                            | Implemented at `/partners`: one shared programme or application, revocable, no provider permissions                                                                                                       |
| Billing and subscriptions                           | Implemented: 7 plans, entitlements, invoices, payment attempts, webhooks; **no payment provider configured, live charging refused**                                                                       |
| Commercial pricing and allowances                   | Implemented: public `/pricing`, corrected plan prices, published allowances enforced per plan, per-period usage metering, `GET /api/account/usage`, Contact Sales enquiries                               |
| Plan-change review                                  | Implemented at `/billing/upgrade`: catalogue price, blockers, organisation question, one pending checkout at a time; **no payment provider configured, so checkout cannot start**                         |
| Sales enquiry inbox                                 | Implemented at `/admin/billing/enquiries` (sales staff only): statuses, assignment, staff-only notes, append-only history, in-app staff notification                                                      |
| Entitlement coverage map                            | Implemented in `src/modules/billing/gates.ts`: every advertised capability with its lowest plan, enforcement point and whether it is operational; six are advertised but not yet built and say so         |
| Analytics and reporting                             | Implemented at `/analytics` and `/admin/analytics`: scoped reports, CSV exports, data-quality findings; finance is owner-only                                                                             |
| A.E. integration boundary                           | Implemented at `/admin/integrations` and `/api/v1/*`: principals, hashed tokens, capability allowlist, human approval, kill switch; **no A.E. deployment is connected**                                   |
| Operational health probe                            | Implemented at `/api/health`: unauthenticated, reports process and database state only, 503 when a configured database stops answering                                                                    |

The home page status panel reports these states from the running system, not from static copy.

## Stack

- **Next.js 16.5.1** (App Router, Turbopack) with **React 19.3.1** and **TypeScript 5.9.3**
- **Tailwind CSS 4.3.5** with a black-and-gold design token layer
- **PostgreSQL 17** with **Drizzle ORM 0.45.4** and SQL migrations
- **Zod 4.6.7** for input validation at every boundary
- **Vitest 5.1.2** for unit and database integration tests (PGlite)
- **Playwright 1.66.0** for browser tests
- **ESLint 10** (flat config) and **Prettier 3** with the Tailwind plugin

Rationale for each decision is recorded in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Quick start

```bash
# 1. Install dependencies
npm install

# 2. Configure the environment
cp .env.example .env.local
#    Set DATABASE_URL to a PostgreSQL 17+ database

# 3. Create the schema and reference data
npm run db:migrate
npm run db:seed
npm run db:verify

# 4. Run the app
npm run dev
```

Without `DATABASE_URL` the app still builds and runs: the catalogue and status panel report the
missing configuration honestly instead of showing empty or invented data.

## Scripts

| Script                                                                  | Purpose                                                                                |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `npm run dev`                                                           | Development server                                                                     |
| `npm run build`                                                         | Production build                                                                       |
| `npm start`                                                             | Serve the production build                                                             |
| `npm run lint`                                                          | ESLint (flat config, Next.js rules + TypeScript)                                       |
| `npm run format` / `format:check`                                       | Prettier write / verify                                                                |
| `npm run typecheck`                                                     | `tsc --noEmit` with strict settings                                                    |
| `npm test`                                                              | Vitest unit + integration tests                                                        |
| `npm run test:e2e`                                                      | Playwright browser tests (add `E2E_DATABASE_URL=...` for data-backed tests)            |
| `npm run db:generate`                                                   | Generate SQL migrations from the Drizzle schema                                        |
| `npm run db:migrate`                                                    | Apply migrations                                                                       |
| `npm run db:seed`                                                       | Seed reference data (regions, currencies, countries, categories, funding types, plans) |
| `npm run db:verify`                                                     | Verify the live schema contains every expected table                                   |
| `npm run auth:bootstrap-owner -- <email>`                               | Grant platform owner to an existing account (audited, CLI only)                        |
| `npm run ingest:run -- <email> [--limit 5] [--source <id>] [--dry-run]` | Retrieve due sources as an authorised operator                                         |
| `npm run verify`                                                        | Format check, lint, typecheck, tests and production build                              |

## Accounts and organisations

- Register at `/register`. Passwords are hashed with Argon2id; sessions are opaque tokens whose
  hashes are stored server-side, with a 7 day idle timeout and a 30 day absolute cap.
- Email verification, password reset and invitations need an email provider. None is configured in
  this milestone, so the UI says plainly that no email was sent. For development and tests set
  `EMAIL_PROVIDER=outbox` and `ALLOW_EMAIL_OUTBOX=true` to store messages in `dev_email_outbox`.
- Create an organisation at `/organisations/new`; the creator becomes the owner. Owners and admins
  can invite people by email, change roles, remove members and transfer ownership. The last owner
  cannot leave or be demoted.
- The first platform owner must be granted from the server:

```bash
npm run auth:bootstrap-owner -- you@example.com
```

No web flow can create or grant platform owner.

### Browser tests with a real database

```bash
E2E_DATABASE_URL="postgresql://caravan:caravan@127.0.0.1:5432/caravan" npm run test:e2e
```

The data-backed specs insert clearly named `e2e-fixture-*` records, exercise the catalogue and
detail pages, and delete the fixtures afterwards. The account specs register `@e2e.test` users,
clean them up before and after the run, and read one-time invitation links from `dev_email_outbox`.
`tests/e2e/provider-portal.spec.ts` walks one provider end to end: claim, platform approval,
programme draft, submission, applicant decision, partner sharing and revocation. Registration is
rate limited per IP, so that spec clears its own `auth.register` bucket before each sign-up and
keeps to four accounts. All of them skip when `E2E_DATABASE_URL` is unset.

## Repository layout

```
src/
  app/                      Next.js App Router routes
    (auth)/                 sign in, register, verify email, forgot/reset password
    account/                profile and security settings
    organisations/          list, create, detail, settings
    invitations/[token]     invitation acceptance
    admin/roles             platform-role administration
    admin/opportunities     staff queue, create, record detail, eligibility, history
    admin/taxonomy          category tree and funding-type vocabulary
    admin/billing           platform billing console (owner only)
    billing/                plans, subscription, invoices, checkout return
    pricing/                public plan comparison, allowances and Contact Sales
    api/webhooks/payments   signed provider webhook endpoint
    api/health              unauthenticated liveness/readiness probe
    opportunities/(catalogue) list page + its loading boundary
    opportunities/[slug]    opportunity detail
    actions/                server actions (CSRF check → module service)
  components/               Presentation components (no business logic)
  proxy.ts                  Next 16 proxy: CSRF cookie + anonymous redirects
  lib/                      Framework-free helpers (money, deadline timezones)
  modules/                  Domain modules
    identity/               passwords, sessions, CSRF, rate limits, roles, permissions
    organisations/          organisation lifecycle, memberships, invitations
    discovery/              search-parameter parsing
    opportunities/          repository, catalogue, validation, lifecycle, revisions, staff service
    taxonomy/               category tree and funding-type management
    auriela/                provider-agnostic assistant contract
    audit/                  audit-event writing and redaction
    notifications/          email composition and provider selection (dev outbox)
    billing/                plans, lifecycle, entitlements, allowances, usage, enquiries, invoices, payments, webhooks
    provider/               provider verification, programmes, applicant decisions
    reviews/                internal review workflow
    profiles/               applicant profiles
    eligibility/            matching and recommendations
  server/db/                Drizzle schema, client, migrations, seed, verification
drizzle/                    Generated SQL migrations
tests/unit | integration | e2e
docs/                       Product, architecture, data, security, integration, roadmap
```

## Documentation

- [Product requirements](docs/PRODUCT_REQUIREMENTS.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Data model](docs/DATA_MODEL.md)
- [Security and data handling](docs/SECURITY.md)
- [A.E. integration contract](docs/AE_INTEGRATION_CONTRACT.md)
- [Eligibility matching](docs/ELIGIBILITY.md)
- [Application workspace](docs/WORKSPACE.md)
- [Ingestion and source provenance](docs/INGESTION.md)
- [Provider, institutional and partner portals](docs/PROVIDERS.md)
- [Subscriptions and billing](docs/BILLING.md)
- [Security intelligence (OLAJI)](docs/OLAJI.md)
- [Release readiness audit](docs/RELEASE_READINESS.md)
- [15-prompt roadmap](docs/ROADMAP_15_PROMPTS.md)
- [Engineering rules](AGENTS.md)

## Recording opportunities

Opportunity records are entered by staff from a verified source:

1. Sign in as an account with the platform `admin` or `owner` role, then open
   `/admin/opportunities`.
2. Create a draft. Amounts, deadlines, applicant types and eligibility requirements are recorded as
   the provider states them; unknown values stay blank rather than guessed.
3. Add structured eligibility requirements on the record page.
4. Record a verification (method, evidence, notes).
5. Submit for review, then approve. Approval is refused while any publication blocker remains.
6. Withdraw a published record with a reason, or mark passed deadlines as expired.

Publication is blocked without a source, so register the source first.

## Source registry and ingestion

A source is the provenance record behind every opportunity. Nothing reaches the catalogue by being
generated: a discovered record waits in the review queue until a reviewer imports it as a draft,
and the draft still needs eligibility, verification and approval before it can be published.

1. Register the source at `/admin/sources`: name, type, exact URL, provider, country and access
   method (`json_feed`, `rss_feed`, `http_page`, `official_api` or `manual`).
2. Record a verification with its method and evidence. Only a verified source can be marked official,
   and changing the source URL invalidates the verification.
3. Run the source from its page (or on a schedule with `npm run ingest:run`). Retrieval is limited to
   public http(s) hosts, refuses private and loopback addresses, caps response size and timeout, and
   records every attempt with its outcome.
4. Review what was found at `/admin/ingestion`. Each record shows what the source actually stated and
   which fields were missing. Import it as a draft, merge it into an existing record, or reject it
   with a reason. The candidate row is kept either way for the audit trail.

Extraction never invents values: unknown amounts, currencies and deadlines stay blank and are listed
as missing. Duplicate suggestions compare the canonical URL, the provider plus title, and title
similarity, and are advisory — a reviewer decides.

## Non-goals at this point

No unattended publishing from sources, no refunds or automated dunning, no live payments in this
build, no A.E. connection, no seeded opportunities, and no email delivery provider. Those arrive in
the milestones listed in the roadmap.
