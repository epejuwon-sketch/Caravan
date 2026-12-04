# Repository baseline (Prompt 01)

Recorded 2026-12-03, before any change in this prompt, from the local clone at
`/workspace/project/Caravan`. Every value below was produced by a command; the command is
named beside it.

## 1. Headline finding: the repository was **not** reset to `README.md`

The brief states that the repository "has reportedly been reduced to only README.md". That is
true of the `main` branch and false of the repository as a whole.

| Fact                         | Command                                    | Observed                                                                                                                                                                                                                   |
| ---------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `main` tree                  | `git ls-tree -r --name-only main`          | `README.md` only                                                                                                                                                                                                           |
| Working branch at audit time | `git branch --show-current`                | `p08-human-verification`                                                                                                                                                                                                   |
| Tracked files on that branch | `git ls-tree -r --name-only HEAD \| wc -l` | 327                                                                                                                                                                                                                        |
| Local branches               | `git branch`                               | `audit/p01-baseline`, `main`, `p02-foundation`, `p03-public-platform`, `p04-core-data-model`, `p05-auth-security`, `p06-opportunity-registry`, `p06-1-security-audit`, `p07-discovery-ingestion`, `p08-human-verification` |
| Remote branches              | `git branch -r`                            | `origin/main` (default), `origin/HEAD`                                                                                                                                                                                     |
| Commits reachable from HEAD  | `git rev-list --count HEAD`                | 12                                                                                                                                                                                                                         |
| Tags                         | `git tag`                                  | none                                                                                                                                                                                                                       |

`main` is a single commit, `041943a` "Initial commit", containing `README.md`. Everything else
lives on stacked feature branches that have not been merged. The audit branch
(`audit/p01-baseline`, commit `cdfbece`) holds the five `CARAVAN_*` programme documents.

**Consequence.** A "fresh foundation" on `main` would leave 327 files of working, tested code
orphaned on unmerged branches. This prompt therefore:

1. leaves `main` untouched;
2. creates `feat/caravan-foundation` from the latest verified commit (`92a9ccc`), so the
   foundation documents describe the system that actually exists and the automated checks can
   run;
3. does not delete, rewrite or force-push anything.

If the owner wants a from-scratch rebuild on `main`, that is a separate, explicit decision. The
documents in this directory give the evidence needed to make it, and the existing branches stay
recoverable.

## 2. Repository identity

| Fact                                               | Command                                                              | Observed                                                                                    |
| -------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Remote                                             | `git remote -v`                                                      | `origin https://github.com/epejuwon-sketch/Caravan.git` (fetch and push)                    |
| Default branch                                     | `git branch -r`                                                      | `origin/main`                                                                               |
| Repository permissions, visibility, Actions status | GitHub REST `GET /repos/epejuwon-sketch/Caravan`                     | **BLOCKED**: the token available to this session returns `401 Bad credentials`. Not guessed |
| Licence                                            | repository files                                                     | none present. An owner decision, not an agent decision                                      |
| Deployment configuration                           | `ls vercel.json netlify.toml Dockerfile docker-compose.yml fly.toml` | none present                                                                                |
| Connected infrastructure                           | `.github/workflows/*`, `scripts/*`                                   | CI and security workflows only; no deploy job, no cloud credentials in the tree             |

## 3. Working tree at the start of this prompt

`git status --short` was empty. The branch was `p08-human-verification` at `92a9ccc`
(`feat(review): human verification, evidence approval and lifecycle control (P08)`), whose parent
is `b018817` (`P07`).

## 4. What the repository actually contains

- **Runtime.** Next.js 16.5.0 (App Router), React 19.3.1, TypeScript 5.9 strict, Node 24
  (`.nvmrc`), PostgreSQL 17, Drizzle ORM 0.45.4, Auth.js (`next-auth` 5.0.0-beta.32),
  Zod 4.6.7, Argon2id via `@node-rs/argon2`.
- **Database.** 54 tables, 39 enum types, 11 forward-only migrations, append-only triggers on
  audit and review history, check constraints on publication state. Verified with
  `information_schema` and `pg_enum` against the local development database.
- **Application surfaces.** Public website (home, about, how it works, seven `/for-*` pathways,
  opportunities catalogue and detail, contact, legal drafts, status), account area, `/review`
  reviewer queue and record screen, health and readiness endpoints.
- **Tests.** 302 unit, 251 database, 47 browser tests, all passing at the audit commit.
- **Documentation.** `README.md`, `AGENTS.md`, nine documents under `docs/`, one ADR, and five
  programme documents at the repository root (`CARAVAN_MASTER_AUDIT.md`,
  `CARAVAN_IMPLEMENTATION_ROADMAP.md`, `CARAVAN_CAPABILITY_REGISTER.md`,
  `CARAVAN_VERIFICATION_LEDGER.md`, `CARAVAN_RISK_REGISTER.md`).
- **CI.** `.github/workflows/ci.yml` runs format check, lint, typecheck, unit tests, database
  tests (Postgres 17 service) and a production build. `security.yml` adds dependency review,
  `npm audit` and CodeQL. Neither workflow deploys.

## 5. What the repository does **not** contain

No deployment, no hosting account, no cloud database, no object storage, no transactional email
provider, no payment provider connection, no AI provider, no scheduler, no admin console, no
application workflow, no document upload, no notifications, no billing. There is no opportunity
record in any environment: every published record ever rendered came from a synthetic test
fixture.

## 6. Environment template

`.env.example` exists, contains 33 variable names and placeholder values only, and is
classification-annotated (`REQUIRED`, `PRODUCTION_REQUIRED`, `OPTIONAL`, `DEVELOPMENT_ONLY`,
`TEST_ONLY`). It was checked for real secrets: none. Seven discovery variables and two CLI-only
switches were missing from it; they were added in this prompt (see §7).

`.env.local` exists on the developer machine and is gitignored. It is not part of the repository.

## 7. Changes made in this prompt

Documentation and configuration only. No application behaviour was changed.

| Change                                             | Reason                                                                                         |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `docs/engineering/REPOSITORY_BASELINE.md`          | This file                                                                                      |
| `docs/architecture/TECHNOLOGY_DECISIONS.md`        | Stack evaluation and decision record                                                           |
| `docs/architecture/SYSTEM_ARCHITECTURE.md`         | Component and boundary architecture, with a Mermaid diagram                                    |
| `docs/architecture/OPPORTUNITY_DATA_GOVERNANCE.md` | Opportunity field contract, provenance and states                                              |
| `docs/security/SECURITY_POLICY.md`                 | Security policy mapped to implemented controls                                                 |
| `docs/product/PRODUCT_VISION.md`                   | Product vision, segments, principles, stage plan                                               |
| `docs/engineering/DEVELOPMENT_STANDARDS.md`        | Standards that bind every later prompt                                                         |
| `docs/engineering/IMPLEMENTATION_STATUS.md`        | Capability status ledger with evidence                                                         |
| `docs/operations/DEPLOYMENT_STRATEGY.md`           | Deployment target, environments, migration and recovery strategy                               |
| `.env.example`                                     | Added the seven `DISCOVERY_*` variables, `REVIEWER_PROVISIONING_ENABLED` and `ALLOW_PROD_SEED` |
| `README.md`                                        | Corrected stale counts and status wording; added a documentation index                         |

## 8. Not done, and why

- No stack replacement. See `docs/architecture/TECHNOLOGY_DECISIONS.md` §6: replacing a working,
  tested Next.js/PostgreSQL system with a split FastAPI + SPA stack would be a rewrite of 327
  files with no evidence of necessity.
- No deployment. There is no hosting account, no domain and no provider credentials in this
  environment; deploying would also be outside Prompt 01's scope.
- No branch deletion, no history rewrite, no change to `main`.
- No fabricated data, no fake tests, no placeholder application files.
