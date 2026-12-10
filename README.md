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

Milestone 1 of 15 — foundation only. What exists today:

| Area                                               | State                                                       |
| -------------------------------------------------- | ----------------------------------------------------------- |
| Public discovery catalogue (verified records only) | Implemented, reads from PostgreSQL                          |
| Opportunity detail with source attribution         | Implemented                                                 |
| Domain model (18 tables) and migrations            | Implemented and tested                                      |
| Permission model and organisation isolation guards | Implemented and unit tested                                 |
| AURIELA funding intelligence                       | Boundary and rules defined; **no provider, not available**  |
| Authentication and accounts                        | **Not implemented** (milestone 2)                           |
| Organisation workspace, reviewer tools             | **Not implemented** (milestones 2, 9)                       |
| Billing and subscriptions                          | Plan architecture only; **no billing, nothing purchasable** |
| A.E. integration                                   | Contract documented only; **no connection**                 |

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

| Script                            | Purpose                                                                     |
| --------------------------------- | --------------------------------------------------------------------------- |
| `npm run dev`                     | Development server                                                          |
| `npm run build`                   | Production build                                                            |
| `npm start`                       | Serve the production build                                                  |
| `npm run lint`                    | ESLint (flat config, Next.js rules + TypeScript)                            |
| `npm run format` / `format:check` | Prettier write / verify                                                     |
| `npm run typecheck`               | `tsc --noEmit` with strict settings                                         |
| `npm test`                        | Vitest unit + integration tests                                             |
| `npm run test:e2e`                | Playwright browser tests (add `E2E_DATABASE_URL=...` for data-backed tests) |
| `npm run db:generate`             | Generate SQL migrations from the Drizzle schema                             |
| `npm run db:migrate`              | Apply migrations                                                            |
| `npm run db:seed`                 | Seed reference data (regions, currencies, countries, categories, plans)     |
| `npm run db:verify`               | Verify the live schema contains every expected table                        |
| `npm run verify`                  | Format check, lint, typecheck, tests and production build                   |

### Browser tests with a real database

```bash
E2E_DATABASE_URL="postgresql://caravan:caravan@127.0.0.1:5432/caravan" npm run test:e2e
```

The data-backed specs insert clearly named `e2e-fixture-*` records, exercise the catalogue and
detail pages, and delete the fixtures afterwards. They skip when `E2E_DATABASE_URL` is unset.

## Repository layout

```
src/
  app/                      Next.js App Router routes
    opportunities/(catalogue) list page + its loading boundary
    opportunities/[slug]    opportunity detail
  components/               Presentation components (no business logic)
  lib/                      Framework-free helpers (money, dates)
  modules/                  Domain modules
    identity/               roles, permissions, session contract
    discovery/              search-parameter parsing
    opportunities/          repository, catalogue service, validation, labels
    auriela/                provider-agnostic assistant contract
    audit/                  audit-event writing and redaction
    billing/                plan catalogue (no billing engine)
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
- [15-prompt roadmap](docs/ROADMAP_15_PROMPTS.md)
- [Engineering rules](AGENTS.md)

## Non-goals in this milestone

No authentication UI, no organisation workspace, no admin console, no AURIELA chat, no billing,
no payments, no A.E. connection, no seeded opportunities. Those arrive in the milestones listed in
the roadmap.
