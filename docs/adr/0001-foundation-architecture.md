# ADR-0001 — Foundation architecture

- **Status:** Accepted (foundation build). Hosting, database provider and licence decisions
  remain open.
- **Date:** 2026-12-03
- **Deciders:** Repository owner (programme direction), engineering (implementation)
- **Supersedes:** none

## Context

CARAVAN starts from an effectively empty repository (baseline commit `041943a`: one 9-byte
README). `CARAVAN_MASTER_AUDIT.md` §8 recommended a stack and listed the alternatives. The
programme requires a foundation that can carry a funding platform with strict integrity rules:
human-verified opportunities, tenant-scoped documents, auditable administration and sandbox-only
payments until launch approval.

The foundation must be deployable, testable and governed before any product feature is written,
and must not lock the project into a vendor that cannot serve Nigeria-first requirements
(local payment providers, low-bandwidth clients, data residency questions).

## Decision

1. **Framework:** Next.js 16 (App Router) with React 19 and TypeScript in strict mode
   (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`).
2. **Database:** PostgreSQL 17 accessed through Drizzle ORM over postgres.js. SQL migrations are
   generated, reviewed and committed; the runtime never creates tables.
3. **Validation:** Zod at every boundary (environment, request payloads, external responses).
4. **Authentication:** Auth.js (NextAuth v5) behind an explicit boundary that fails closed when
   unconfigured. Providers and the identity model arrive in P05.
5. **UI:** Tailwind CSS 4 with CSS custom properties for design tokens. No component library
   decision yet; the shell is deliberately minimal until P19.
6. **Testing:** Vitest for unit and integration tests, Playwright for browser tests, PostgreSQL
   for database tests (no mocked database).
7. **Security:** security headers and a nonce-based CSP at the edge (`proxy.ts`), structured
   JSON logs with redaction, request IDs, and a payment safety gate that treats live provider
   keys as unsafe until explicitly approved.
8. **Deployment:** platform-agnostic Node.js runtime; any host that supports Next.js and managed
   PostgreSQL. The hosting choice is a P21 decision and is not encoded in the application.

## Consequences

Positive:

- One language and type system across the stack; strict types catch configuration and data
  shape errors early.
- SQL-first migrations keep the integrity constraints (the product's core promise) in the
  database, reviewable by a human.
- Swapping hosting or the database vendor stays possible; nothing depends on a proprietary SDK.
- The fail-closed auth boundary means an incomplete deployment cannot accidentally accept logins.

Negative:

- Next.js and Auth.js move quickly; `next-auth@5` is still beta and must be pinned and reviewed
  on upgrade.
- Drizzle's error objects wrap driver errors, so error mapping must walk the cause chain (done in
  `src/modules/database/errors.ts`).
- Tailwind 4 is young; class-based styling without a component library will need consolidation at
  P19.

## Alternatives considered

| Alternative                    | Why not chosen now                                                                            |
| ------------------------------ | --------------------------------------------------------------------------------------------- |
| Remix / React Router 7         | Viable; Next.js has the broader hosting and image story for a marketing-heavy catalogue       |
| SvelteKit                      | Smaller ecosystem for the integrations this platform needs                                    |
| Prisma                         | Good tooling, but less direct control over SQL constraints and heavier runtime for edge cases |
| Raw `pg` + hand-written SQL    | Maximum control, too much boilerplate for the current team size                               |
| Supabase / Firebase as backend | Couples the platform to a vendor before residency and procurement questions are answered      |
| Django / Rails                 | Strong admin story, but splits the language and type system from the frontend                 |

## Follow-up decisions

- Managed PostgreSQL provider and region (data residency).
- Hosting platform and preview environment strategy.
- Licence (repository is public; licence choice is the owner's).
- Object storage provider for applicant documents (P11).
- Email and notification providers (P12).
