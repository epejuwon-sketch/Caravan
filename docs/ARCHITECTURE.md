# CARAVAN — Architecture

## 1. Repository baseline (start of milestone 1)

| Item              | Value                                                         |
| ----------------- | ------------------------------------------------------------- |
| Branch            | `main`                                                        |
| Commit            | `f38fcf5040e08980fffe1e72a2027430430ab7bd` ("Initial commit") |
| Remote            | `https://github.com/epejuwon-sketch/Caravan.git`              |
| Files             | `README.md` only (9 bytes: `# Caravan`)                       |
| Clone             | shallow (`git rev-parse --is-shallow-repository` → `true`)    |
| Toolchain present | Node.js 24.22.3, npm 12.2.2, no PostgreSQL server             |

There was no existing framework, dependency or code to preserve, and nothing was imported from the
previous CARAVAN codebase. Everything below was created in this milestone.

## 2. Technology decisions

| Decision               | Choice                                                                   | Why                                                                                                                                                       |
| ---------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Language               | TypeScript 5.9 (strict, `noUncheckedIndexedAccess`)                      | Type safety at every boundary; ecosystem alignment with the chosen framework                                                                              |
| Framework              | Next.js 16.5.1 App Router                                                | Server components keep database access off the client, give a first-class route/middleware story, and support the future admin surfaces in one deployable |
| UI runtime             | React 19.3.1                                                             | Required by Next 16; server components avoid shipping domain logic to the browser                                                                         |
| Styling                | Tailwind CSS 4.3.5 with `@theme` tokens                                  | Design tokens in one place, no CSS-in-JS runtime, small production CSS                                                                                    |
| Database               | PostgreSQL 17                                                            | Correct fit for relational ownership rules, enums, check constraints, JSONB audit metadata and array filters on applicant types                           |
| Data access            | Drizzle ORM 0.45.4 + drizzle-kit 0.31.11                                 | Typed schema as the single source of truth, plain SQL migrations that can be reviewed and run without an ORM runtime                                      |
| Validation             | Zod 4.6.7                                                                | One schema drives URL parsing, API input validation and publish gating                                                                                    |
| Unit/integration tests | Vitest 5.1.2                                                             | Fast TS-native runner; integration tests execute the real migration SQL on PGlite (PostgreSQL compiled to WASM) so no external service is needed in CI    |
| Browser tests          | Playwright 1.66.0                                                        | Real browser, accessibility-oriented role selectors, runs against the production build                                                                    |
| Lint/format            | ESLint 10 flat config (`eslint-config-next` + TypeScript) and Prettier 3 | Consistent, enforceable standards without a custom toolchain                                                                                              |

Rejected alternatives: a separate Express API (duplicates Next's routing and adds a second
deployment for no milestone-1 benefit); Prisma (viable, but Drizzle's SQL-first migrations and
check-constraint support fit the governance requirements more directly); client-side data fetching
(moves authorisation decisions into the browser, which the security model forbids).

## 3. Runtime shape

```
Browser ──HTTP──▶ Next.js (App Router, server components)
                     │
                     ├─ src/modules/*      domain logic (no React)
                     └─ src/server/db/*    Drizzle client ──▶ PostgreSQL
```

- Pages are server components. They call module services, never the database directly from
  components.
- `src/components/*` is presentation only: props in, markup out, no queries and no authorisation
  decisions.
- `src/lib/*` is framework-free (money, dates) and safe to import anywhere.
- `src/server/db/*` owns the schema, the connection pool and migrations.

## 4. Module boundaries

| Module          | Responsibility                                                                | Must not                              |
| --------------- | ----------------------------------------------------------------------------- | ------------------------------------- |
| `identity`      | Platform/organisation roles, permission matrix, session contract              | Contain UI or database queries        |
| `discovery`     | Parse and validate untrusted search params                                    | Query the database                    |
| `opportunities` | Repository queries, catalogue service, input validation, publish gate, labels | Render UI                             |
| `auriela`       | Provider-agnostic assistant contract, honest availability                     | Call a provider or expose credentials |
| `audit`         | Audit-event writing and metadata redaction                                    | Store secrets or document contents    |
| `billing`       | Plan catalogue and intended entitlements                                      | Charge, invoice or grant entitlements |
| `notifications` | Reserved for milestone 8                                                      | —                                     |
| `organisations` | Reserved for milestone 2 (membership lifecycle)                               | —                                     |

Dependency direction: `app` → `modules` → `server/db` and `lib`. Modules never import from `app`
or `components`, and no module imports another module's internals — only its public functions.

Planned modules that do not yet exist as code (created in their milestones): source ingestion,
eligibility matching, application management, administration, analytics, integration interfaces.

## 5. Rendering and failure strategy

- The catalogue and home status panel are `dynamic = 'force-dynamic'`: they must reflect live
  database state, never a stale build-time snapshot.
- Database access failures are mapped to explicit outcomes — `unconfigured`, `unavailable`,
  `not_found` — and each renders a different honest message. A missing `DATABASE_URL` is never
  presented as "no opportunities exist".
- Error details stay server-side. Client error boundaries log only the Next.js digest.
- Unknown or unpublished opportunity slugs render the 404 page with a real HTTP 404 status.
  The catalogue's `loading.tsx` lives inside the `(catalogue)` route group so its Suspense
  boundary does not wrap the detail route; otherwise the response streams before `notFound()` is
  thrown and the status would be 200.
- Loading states are real skeletons, not fabricated content.

## 6. Security boundaries (summary)

Server-side authorisation, organisation-scoped checks, validated inputs, parameterised SQL,
salted IP hashing for audit, redaction of credential-like metadata, security headers, and a
publication gate enforced in both code and the database. Full detail in
[SECURITY.md](SECURITY.md).

## 7. Extensibility

- **New funding types / applicant types**: additive enum values plus labels; no schema redesign.
- **New countries/currencies**: reference data rows; `is_launch_market` controls rollout.
- **New markets**: add region, country and currency rows, then enable discovery filters; no code
  change required for data, only for locale copy.
- **New AI provider**: implement `FundingIntelligenceProvider` and register it behind
  `getAurielaAvailability`; the interface and rules already exist.
- **A.E. integration**: an authenticated API layer is planned; see
  [AE_INTEGRATION_CONTRACT.md](AE_INTEGRATION_CONTRACT.md).
- **Billing**: plan catalogue and `subscription_plans` table exist; provider, subscriptions and
  entitlements are milestone 11.

## 8. Known limitations (milestone 1)

- No authentication or session implementation; there is no login UI and no route is gated yet.
  Public routes are read-only by design.
- No rate limiter is wired up; `RATE_LIMIT_DRIVER` is reserved. Public routes are read-only and
  parameterised, and the limiter lands with the write surfaces in milestone 2.
- Content-Security-Policy allows inline scripts because Next injects its bootstrap script without
  a nonce. A nonce-based policy is scheduled for the hardening milestone.
- No object storage exists; `documents` holds metadata only and uploads are not enabled.
- No email provider; notifications are stored in the database only, and no email is sent.
- The integration test suite runs on PGlite (PostgreSQL 17-compatible). Production migrations were
  additionally verified against a real PostgreSQL 17 server in this milestone.

## 9. Verification evidence

See the final report in the milestone summary: formatting, lint, typecheck, 63 unit tests,
15 database integration tests, 9 browser tests without a database, 13 with a database, a
production build, and schema verification against PostgreSQL 17.
