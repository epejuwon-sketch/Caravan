# Development standards

These standards bind every prompt in the programme. They are enforced by tooling where possible and
by review where not.

## 1. Repository structure

```
src/app/                route handlers and pages (thin adapters only)
src/content/            public copy and the page registry; never inline marketing copy in components
src/components/         UI primitives, navigation, forms
src/lib/                cross-cutting: logger, errors, api-response, request-id, csp, rate-limit
src/modules/<domain>/   schema, repositories, services — the domain
src/proxy.ts            security headers, CSP nonce, request id (Next 16 proxy convention)
drizzle/                generated SQL migrations, snapshots and journal
scripts/                operational CLIs (db, discovery, review)
tests/{unit,api,db,e2e,e2e-auth}/
docs/                   architecture, engineering, security, product, operations
.github/workflows/      CI and security workflows
```

Rules:

- A page or route handler may call a module service. It may not query the database.
- A module may call another module only through a service or repository interface, never by
  importing another module's table definitions.
- New directories require real files. No placeholder or empty structure.
- `backend/`, `frontend/` and `infrastructure/` do not exist because the architecture is a single
  application. They appear only if the split in `TECHNOLOGY_DECISIONS.md` §5 happens.

## 2. Formatting, linting and types

| Gate       | Tool                 | Command                | Requirement   |
| ---------- | -------------------- | ---------------------- | ------------- |
| Formatting | Prettier             | `npm run format:check` | Must pass     |
| Linting    | ESLint (flat config) | `npm run lint`         | Zero warnings |
| Types      | TypeScript strict    | `npm run typecheck`    | Zero errors   |
| Build      | Next.js              | `npm run build`        | Must succeed  |

`npm run verify` runs format, lint, typecheck, unit tests and build. CI runs the same plus database
tests.

Type rules: no `any` without a written justification; no non-null assertion on external input; no
`as` cast to silence a type error (fix the type or narrow it).

## 3. Testing

| Suite    | Command             | What it proves                                                                             | Database needed           |
| -------- | ------------------- | ------------------------------------------------------------------------------------------ | ------------------------- |
| Unit     | `npm run test:unit` | Pure logic, parsers, validation, API handlers with stubs                                   | No                        |
| Database | `npm run test:db`   | Migrations from zero, constraints, triggers, cross-account isolation, repository behaviour | Yes (`TEST_DATABASE_URL`) |
| Browser  | `npm run test:e2e`  | Real pages against a production build                                                      | Yes for data-backed flows |

Rules:

1. **No fake tests.** A test must be able to fail. A test that asserts a constant proves nothing.
2. **Refusal paths are mandatory.** Every authorisation, validation and state-machine change needs a
   test that proves the refusal, not only the success.
3. **No mocks for the database.** The `db` project runs against PostgreSQL because constraints and
   triggers are part of the behaviour under test. Network calls are injected as fetchers instead of
   mocked modules.
4. **Fixtures are synthetic** and labelled. Never a real applicant's data.
5. **A passing suite is not verification.** See §9.

## 4. Dependencies

- Pin exact versions in `package.json`; commit `package-lock.json`; install with `npm ci`.
- A new dependency needs a stated reason in the pull request: what it replaces, its licence, its
  maintenance status and its transitive weight.
- No dependency for something the platform already has (a date library when `Intl` suffices, a state
  library when server components suffice).
- Security advisories are handled through the `security.yml` workflow; a high-severity advisory
  blocks a release until resolved or explicitly accepted.

## 5. Configuration and environment

- `src/modules/config/env-spec.ts` is the single declaration of every variable: name,
  classification (`REQUIRED`, `PRODUCTION_REQUIRED`, `OPTIONAL`, `DEVELOPMENT_ONLY`, `TEST_ONLY`),
  type and default.
- Application code reads configuration only through `getEnv()`. `process.env` outside that module is
  a lint-worthy defect; CLI scripts may read it directly but must document the variable in
  `.env.example`.
- `.env.example` is the committed template and holds placeholders only.
- A missing required variable fails startup with a named error; a missing optional variable is
  reported as `NOT_CONFIGURED`, never silently defaulted.

## 6. Logging and errors

- Structured JSON logs through `src/lib/logger.ts`, with request id and redaction of secret-shaped
  keys.
- Log levels: `error` for a failed operation, `warn` for a degraded state, `info` for a completed
  business event, `debug` for development only.
- Never log a password, token, cookie, full document content or payment credential.
- Errors are `AppError` with a stable `code` (`BAD_REQUEST`, `UNAUTHORISED`, `FORBIDDEN`,
  `NOT_FOUND`, `CONFLICT`, `RATE_LIMITED`, `INTERNAL`, `NOT_CONFIGURED`) and a message safe to show.
- Database errors are translated with `toAppErrorFromDatabase`; never surface a driver message.
- A caught error that is not rethrown must be logged with context.

## 7. API conventions

- Route handlers live under `src/app/api/**/route.ts` and return JSON with a consistent envelope.
- Status codes: 200 read, 201 create, 204 no content, 400 validation, 401 unauthenticated, 403
  unauthorised, 404 not found, 409 conflict, 422 semantic refusal, 429 rate limited, 503 not
  configured.
- Request bodies are validated with Zod before any side effect.
- No API version prefix yet, because no external consumer exists. The first public API must introduce
  `/api/v1` and keep the rule that a breaking change is a new version.
- Error responses never include a stack trace, a SQL fragment or an internal identifier the caller
  did not supply.

## 8. Database and migrations

- Forward-only. `npm run db:generate`, review the SQL, append hand-written triggers, then
  `npm run db:migrate`.
- One migration, one intent. A generated migration that mixes enum changes and table creation is
  split, because PostgreSQL cannot use a new enum value in the transaction that adds it.
- Never edit an applied migration. Fix forward.
- Production migration requires `ALLOW_PROD_MIGRATION=true` and a backup.
- `drizzle-kit` does not model triggers, partial indexes or functions; those are maintained by hand
  and must be copied into any migration that recreates the table.
- Every migration is covered by the `db` suite, which re-applies the full chain to a temporary
  database.

## 9. Implementation status vocabulary

Two vocabularies are in use and they must not be confused.

| Term                    | Meaning                                                             | Evidence required                         |
| ----------------------- | ------------------------------------------------------------------- | ----------------------------------------- |
| `NOT_IMPLEMENTED`       | No code                                                             | —                                         |
| `IN_PROGRESS`           | Partially built, not usable                                         | —                                         |
| `IMPLEMENTED`           | Code exists and does what it says                                   | Code review, build                        |
| `TESTED`                | Automated tests exercise the behaviour, including refusal paths     | Test run output                           |
| `VERIFIED`              | Exercised end to end against a deployed environment                 | Browser or API run against the deployment |
| `BLOCKED`               | Cannot proceed without an external decision, credential or contract | Named blocker                             |
| `PARTIALLY_IMPLEMENTED` | Some sub-capabilities exist, others do not                          | Per-capability notes                      |
| `SIMULATED`             | Behaves as if working but is not connected to the real system       | Must say what is simulated                |

Rule: **unit tests never justify `VERIFIED`.** Nothing in this repository is `VERIFIED` today,
because nothing is deployed.

## 10. Prompt workflow

Every implementation prompt must:

1. audit the existing behaviour before changing it;
2. implement only the requested scope;
3. run the relevant suites;
4. fix regressions it caused;
5. document what is incomplete;
6. provide command output as evidence;
7. preserve working functionality from earlier prompts.

A prompt may not delete a working feature to make its own tests pass. If a feature must go, that is
an explicit decision recorded in the report.

## 11. Git and review

- Work on a dedicated branch; never push to `main`.
- Commit messages: `type(scope): summary` with a body that states what changed and why.
- A commit must leave the tree green: format, lint, typecheck, unit tests at minimum.
- No secrets, no `.env` files, no build output, no `node_modules`.
- Pull requests state: what changed, evidence, risks, and what is not done.

## 12. Definition of done

A capability is done when all of these are true:

- [ ] The happy path works.
- [ ] The refusal paths are implemented and tested.
- [ ] Authorisation is enforced server-side.
- [ ] Inputs are validated and outputs encoded.
- [ ] Errors are safe and logged.
- [ ] The database change is a reviewed migration with a test.
- [ ] Documentation states the real status.
- [ ] The relevant suites pass, with output recorded.
- [ ] Known gaps are recorded in `IMPLEMENTATION_STATUS.md` and, where material, in the risk register.
