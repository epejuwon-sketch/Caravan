# AGENTS.md — repository memory

## What this repository is

CARAVAN: a standalone funding and opportunities platform. It is not a module of E.V. or ULTRON. Work only inside this repository.

## Current state (baseline `041943a`, 2026-12-03)

The repository is empty apart from `README.md`. There is no application code, database, migration, test, CI pipeline or deployment configuration. Do not assume otherwise, and do not describe absent features as working.

The audit set is the source of truth for the baseline:

- `CARAVAN_MASTER_AUDIT.md` — findings, evidence, final report
- `CARAVAN_CAPABILITY_REGISTER.md` — capability status and target milestone
- `CARAVAN_VERIFICATION_LEDGER.md` — claim → method → observed result
- `CARAVAN_RISK_REGISTER.md` — risks and mitigations
- `CARAVAN_IMPLEMENTATION_ROADMAP.md` — sequenced prompts P02–P21

## Working rules

1. Status vocabulary is strict: IMPLEMENTED, TESTED, VERIFIED, PARTIALLY_IMPLEMENTED, SIMULATED, BLOCKED, NOT_IMPLEMENTED. Unit tests alone never justify VERIFIED; an exercised end-to-end run against a deployed environment does.
2. Never fabricate opportunities, integrations, customers, revenue or metrics. Test fixtures must be labelled as fixtures.
3. An AI-discovered opportunity can only reach `DISCOVERED`. Human review plus stored source evidence is required for `VERIFIED` and `PUBLISHED`.
4. Payments: test/sandbox keys only. No real charges, transfers or refunds. Live mode requires `BILLING_LIVE_ENABLED` plus a recorded approval.
5. Frontend: make functional UI changes only until P19, which is the designated consolidation, responsive and accessibility stage.
6. Every capability change must add ledger entries and update the capability register.

## Build and test commands

None yet. They are introduced in P02 (Foundation and Governance). Do not invent commands that the repository cannot run.

## Next milestone

P02 — Foundation and Governance, pending owner approval of ADR-001 (stack choice) in `CARAVAN_MASTER_AUDIT.md` §8.
