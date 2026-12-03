# Engineering governance

Rules that keep CARAVAN's claims true. They apply to every contributor, human or agent.

## 1. Status vocabulary

Every capability claim carries exactly one status:

| Status                  | Meaning                                                                        |
| ----------------------- | ------------------------------------------------------------------------------ |
| `IMPLEMENTED`           | Code exists and is reachable, but has not been exercised by an automated check |
| `TESTED`                | Exercised by an automated test against real code paths                         |
| `VERIFIED`              | Exercised end-to-end in a deployed environment, with evidence recorded         |
| `PARTIALLY_IMPLEMENTED` | Some paths exist; others are absent and named                                  |
| `SIMULATED`             | Behaves against mocks or fixtures only                                         |
| `BLOCKED`               | Cannot proceed without an owner decision, credential or external approval      |
| `NOT_IMPLEMENTED`       | No artifact exists                                                             |

A passing unit test never justifies `VERIFIED`. `VERIFIED` requires the command, the environment
and the observed output to be recorded in `CARAVAN_VERIFICATION_LEDGER.md`.

## 2. Definition of done

A milestone is done when all of the following hold:

1. The feature works against real dependencies, not stubs.
2. `npm run verify` passes: formatting, lint, typecheck, unit tests, production build.
3. Database changes have a migration that was applied to a disposable database by the test suite.
4. Security-relevant changes have tests for the failure modes (denied, unconfigured, invalid
   input), not only the happy path.
5. New configuration variables have a spec entry, an `.env.example` line and validation.
6. Documentation describes the capability **and its limits**.
7. `CARAVAN_VERIFICATION_LEDGER.md` and `CARAVAN_CAPABILITY_REGISTER.md` are updated with
   evidence. Absence of evidence means the capability stays `IMPLEMENTED`.
8. A rollback path is documented for anything that changes data or money.

## 3. Pull requests

- One milestone or one defect per pull request; no drive-by refactors.
- The description states what changed, what was verified and how, and what remains unverified.
- Required checks: `verify` (format, lint, typecheck, unit tests, build), `database` (integration
  tests) and `browser` (Playwright) on pull requests.
- Direct pushes to `main` are not allowed once branch protection is enabled by the repository
  owner. Until then, contributors must still open a pull request.
- Security-relevant changes (auth, permissions, uploads, payments, data access) need a second
  reviewer.

## 4. Honesty rules

1. Never fabricate opportunities, funders, customers, revenue, usage or success rates — in code,
   fixtures, screenshots, documentation or marketing copy.
2. Test fixtures are synthetic and labelled as such.
3. An AI-discovered opportunity may only reach `DISCOVERED`. Human review with stored source
   evidence is required for `VERIFIED` and `PUBLISHED`.
4. A subsystem that is not configured reports `NOT_CONFIGURED`. Never a green status, never a
   silent fallback that looks like success.
5. Do not describe the platform as production-ready on the strength of unit tests.

## 5. Data and migrations

- Migrations are forward-only; applied migrations are never edited.
- Destructive changes need a backfill plan, a rollback plan and a reviewer.
- Production migrations require `ALLOW_PROD_MIGRATION=true` and an explicit pipeline step.
- Every table that holds user or organisation data needs an owner, a retention period and a
  deletion path before it ships.

## 6. Secrets

- No secret in the repository, in logs, in error responses or in a chat window.
- Local secrets live in `.env.local` (mode `0600`); CI uses scoped repository secrets; production
  uses the platform secret store.
- Rotate on exposure and on schedule. Record rotation in the operations runbook (P21).

## 7. Frontend discipline

Until P19, frontend changes are functional only: new routes and states needed by the milestone,
not redesigns. P19 is the designated consolidation, responsive and accessibility stage. Existing
frontend work is preserved in earlier milestones.

## 8. Review of AI-generated work

AI-generated code is treated as a draft by an unverified author:

- The reviewer checks behaviour, not the description of behaviour.
- Tests must exercise real code paths; mocks require justification.
- Generated migrations are read line by line before being applied.
- Any claim in a pull request description that is not backed by a command output is removed.
