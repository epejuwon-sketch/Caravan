# Development

## Requirements

- Node.js 24 (`.nvmrc`); `package.json` requires at least 20.9.
- PostgreSQL 17 (the baseline migration uses `gen_random_uuid()` and `timestamptz`).

## First-time setup

```bash
npm ci
cp .env.example .env.local
```

Edit `.env.local`:

- `DATABASE_URL` — the development database.
- `AUTH_SECRET` — at least 32 characters, for example `openssl rand -base64 48`.
- `TEST_DATABASE_URL` — a separate database for integration tests. Its name must end in
  `_test`; the test setup refuses to run otherwise.

Never commit `.env.local`. Only `.env.example` is tracked, and it contains no real values.

### Creating the local databases

```bash
sudo -u postgres psql -c "CREATE ROLE caravan LOGIN PASSWORD 'change-me' CREATEDB;"
sudo -u postgres createdb -O caravan caravan_dev
sudo -u postgres createdb -O caravan caravan_test
```

`CREATEDB` is needed because the migration tests create and drop a temporary database so they
never touch shared data.

Then apply migrations and start the server:

```bash
npm run db:migrate
npm run dev
```

`http://localhost:3000/status` shows the readiness report. With a valid `DATABASE_URL` and
current migrations the overall state is `READY`; subsystems that are not part of this stage
(auth providers, payments, storage, email) report `NOT_CONFIGURED`.

## Environment contract

Every variable is declared once in `src/modules/config/env-spec.ts` with a classification:

| Classification        | Meaning                                                  |
| --------------------- | -------------------------------------------------------- |
| `REQUIRED`            | The build cannot serve its current capability without it |
| `PRODUCTION_REQUIRED` | Mandatory only when `NODE_ENV=production`                |
| `OPTIONAL`            | Feature-gated; absence is reported, not fatal            |
| `DEVELOPMENT_ONLY`    | Local tooling only                                       |
| `TEST_ONLY`           | Used by the test suite, never by the running app         |

Adding a variable means adding a spec entry, a line in `.env.example`, and a test if the
validation is non-trivial. Reading configuration directly from `process.env` outside
`src/modules/config/` is not allowed; use `getEnv()` or `getEnvReport()`.

Blank values are treated as missing. Values are never printed: the readiness report and logs
expose key names and states only.

## Database

- Client: `postgres` (postgres.js) wrapped by Drizzle in `src/modules/database/client.ts`.
- Schema: `src/modules/database/schema/`.
- Migrations: generated into `drizzle/` by `npm run db:generate`, applied by `npm run db:migrate`.

Workflow for a schema change:

1. Edit the schema module.
2. `npm run db:generate` — review the generated SQL; rename the file descriptively and update
   the tag in `drizzle/meta/_journal.json` if you do.
3. `npm run db:migrate` against the development database.
4. `npm run test:db` — the suite applies the same migrations to a disposable database.
5. Commit the schema, the SQL file and the snapshot together.

Rules:

- Migrations are forward-only. Never edit an applied migration; add a new one.
- Destructive statements (`DROP`, type narrowing, `NOT NULL` without a backfill) need a
  documented rollback plan in the pull request.
- Production migrations require `ALLOW_PROD_MIGRATION=true` in addition to `NODE_ENV=production`;
  `scripts/db-migrate.ts` refuses otherwise. Run them as an explicit pipeline step, not on boot.
- `npm run db:reset` drops and rebuilds a local database. It refuses unless
  `CONFIRM_DB_RESET=reset` is set, `NODE_ENV` is not production, and the database name ends in
  `_dev` or `_test`.

## Testing

| Suite                | Command             | Needs                                                            |
| -------------------- | ------------------- | ---------------------------------------------------------------- |
| Unit and API         | `npm run test:unit` | Nothing                                                          |
| Database integration | `npm run test:db`   | `TEST_DATABASE_URL`                                              |
| Browser              | `npm run test:e2e`  | A production build; Chromium (`npx playwright install chromium`) |

The unit project stubs the `server-only` marker so server modules can be imported directly.
Database tests run against `TEST_DATABASE_URL`; the migration tests create a temporary
database and drop it afterwards. Browser tests start `npm start` on port 3100 unless
`E2E_BASE_URL` points at an existing deployment.

Rules:

- Tests must exercise real code paths. Do not mock the database, the HTTP layer or the
  application modules to make a test pass.
- Fixtures must be clearly synthetic; never copy real opportunities, organisations or personal
  data into the repository.
- A passing unit test proves behaviour, not production readiness. Only an exercised deployment
  earns `VERIFIED` in the capability register.

## Logging

`src/lib/logger.ts` emits one JSON object per line. Levels: `debug`, `info`, `warn`, `error`,
`silent`. Values are redacted before serialisation: connection strings, bearer tokens,
Paystack/Flutterwave keys, long hex strings and `*_SECRET`/`*_TOKEN`-style pairs. Stack traces
stay server-side and are never returned in HTTP responses.

## Troubleshooting

| Symptom                                           | Cause                                                                  | Fix                                                                |
| ------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `/status` shows `INCOMPLETE` for configuration    | `DATABASE_URL` or `APP_URL` missing or blank                           | Check `.env.local`; restart the dev server                         |
| Readiness 503 with `database: UNAVAILABLE`        | Wrong credentials, database down, or migrations not applied            | `npm run db:check` prints the reason without the connection string |
| `MIGRATIONS_PENDING`                              | New migration file not applied                                         | `npm run db:migrate`                                               |
| `npm run test:db` exits before running            | `TEST_DATABASE_URL` unset or its database name does not end in `_test` | Fix the variable; never point it at shared data                    |
| Playwright fails to launch                        | Browser not installed                                                  | `npx playwright install chromium`                                  |
| Build fails with `DATABASE_URL is not configured` | A page tried to reach the database during static generation            | Mark the page `dynamic = "force-dynamic"` or fix the configuration |
