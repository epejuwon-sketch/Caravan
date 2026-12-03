# AGENTS.md — repository memory

## What this repository is

CARAVAN: a standalone funding and opportunities platform. It is not a module of E.V. or ULTRON.
Work only inside this repository.

## Current state

Foundation build (v0.1.0) plus the public platform, branch `p03-public-platform`, 2026-12-03.
Next.js 16 + React 19 + TypeScript strict + PostgreSQL 17 + Drizzle + Auth.js boundary, with unit,
database and browser suites (132 unit/API, 26 database, 41 browser tests passing locally).

Exists: the public website (home, about, how it works, who we serve, seven `/for-*` pathways,
opportunities empty state, contact, legal drafts, status), content model in `src/content/`, SEO
(metadata, sitemap, robots, Open Graph image), contact form with shared validation, environment
contract, database client and baseline migration, liveness and readiness endpoints, security
headers/CSP, structured logging with redaction, request IDs, payment mode detection with a live-key
safety gate, tooling and CI workflows.

Does not exist: accounts, sessions, organisations, opportunity records, search, applications,
documents, notifications, billing, admin, background jobs, contact delivery, any deployment.
Never describe these as working.

Sources of truth:

- `CARAVAN_MASTER_AUDIT.md` — audit, plus §13 for the P02 update
- `docs/PUBLIC_PLATFORM.md` — public routes, content model and contact API
- `CARAVAN_CAPABILITY_REGISTER.md` — per-capability status
- `CARAVAN_VERIFICATION_LEDGER.md` — claim → method → observed result (§G for P02, §H for P03)
- `CARAVAN_RISK_REGISTER.md` — risks and mitigations
- `CARAVAN_IMPLEMENTATION_ROADMAP.md` — sequenced prompts P02–P21
- `docs/ENGINEERING_GOVERNANCE.md` — definition of done and honesty rules

## Commands

```bash
npm ci
npm run dev            # http://localhost:3000
npm run verify         # format:check + lint + typecheck + test:unit + build
npm run test:unit      # unit + API tests, no database
npm run test:db        # database integration tests, needs TEST_DATABASE_URL
npm run build && npm run test:e2e   # Playwright against the production build
npm run db:generate / db:migrate / db:status / db:check
CONFIRM_DB_RESET=reset npm run db:reset   # local only, name must end _dev/_test
```

Setup and troubleshooting: `docs/DEVELOPMENT.md`.

## Structure

```
src/app/                 App Router pages and route handlers
src/content/             All public copy and page registry (never inline copy in components)
src/components/          UI primitives, navigation, home sections, forms
src/lib/                 cross-cutting: logger, errors, api-response, request-id, csp, rate-limit, version
src/modules/config/      env-spec.ts (declarative contract), env.ts, payments.ts
src/modules/database/    client.ts, schema/, migrations.ts, errors.ts, transactions.ts
src/modules/auth/        Auth.js boundary (no providers yet)
src/modules/health/      readiness model
src/modules/contact/     shared contact validation schema
src/proxy.ts             security headers, CSP nonce, request id (Next 16 proxy convention)
drizzle/                 generated SQL migrations and journal
scripts/                 db maintenance and destructive-operation guards
tests/{unit,api,db,e2e}/ Vitest and Playwright suites
```

## Conventions and gotchas

1. **Configuration is declared once** in `src/modules/config/env-spec.ts`. Do not read
   `process.env` elsewhere; use `getEnv()` / `getEnvReport()`. Blank means missing. Never print
   values — only key names and states.
2. **Server-only modules** import `server-only`. Vitest aliases that marker to
   `tests/stubs/server-only.ts`, so tests can import server code directly. Do not remove the
   imports to make tests pass.
3. **Drizzle wraps driver errors.** Use `postgresErrorCode()` (walks the `cause` chain) and
   `toAppErrorFromDatabase()`, never `error.code` directly.
4. **Migrations are forward-only.** `npm run db:generate`, then review and rename the SQL file and
   update its tag in `drizzle/meta/_journal.json`. Production requires `ALLOW_PROD_MIGRATION=true`.
5. **Auth is a boundary, not a login.** `/api/auth/*` returns 503 `NOT_CONFIGURED` while no
   provider exists. Do not add a placeholder provider.
6. **Vitest configs are `.mts`** because `package.json` has no `"type": "module"`. The `db` project
   loads `.env.local` via `scripts/load-env.ts` and then strips optional integration variables so
   the suite always tests the "foundation only" environment.
7. **Database tests need `CREATEDB`** on the test role: the migration suite creates and drops a
   temporary database.
8. **Playwright** starts `npm start` on port 3100, so run `npm run build` first; set `E2E_BASE_URL`
   to test an existing deployment.
9. **Every page is dynamically rendered** because the CSP nonce only reaches script tags during
   dynamic rendering. Removing `export const dynamic = "force-dynamic"` from `src/app/layout.tsx`
   silently breaks hydration in production. See `docs/PUBLIC_PLATFORM.md`.
10. **Public copy lives in `src/content/`.** `tests/unit/content-integrity.test.ts` enforces the
    honesty rules: no testimonials, social proof, prices or funding amounts, and planned features
    marked as planned.
11. **Contact delivery is intentionally absent.** `POST /api/contact` validates and returns
    `503 NOT_CONFIGURED`; never make it report success until a real transport exists.
12. **Next 16 uses `proxy.ts`**, not `middleware.ts`. The proxy sets the CSP nonce and the request
    id on both request and response so handlers and clients agree on the id.

## Working rules

1. Status vocabulary is strict: IMPLEMENTED, TESTED, VERIFIED, PARTIALLY_IMPLEMENTED, SIMULATED,
   BLOCKED, NOT_IMPLEMENTED. Unit tests never justify VERIFIED; that needs an exercised deployment.
2. Never fabricate opportunities, integrations, customers, revenue or metrics. Fixtures are
   synthetic and labelled.
3. AI-discovered opportunities can only reach `DISCOVERED`. Human review plus stored source
   evidence is required for `VERIFIED` and `PUBLISHED`.
4. Payments: sandbox only. No real charges. Live keys are unsafe unless `BILLING_LIVE_ENABLED=true`
   and a recorded approval exists.
5. Frontend changes are functional only until P19 (consolidation, responsive, accessibility).
6. Every capability change updates the ledger and the capability register.

## Next milestone

P03 — Public shell and content baseline (the shell exists; P03 adds content pages, metadata and
route smoke tests). P04 — core product schema — follows. Open owner decisions: hosting, managed
PostgreSQL provider, licence, and the location of the Freebuff programme specification.
