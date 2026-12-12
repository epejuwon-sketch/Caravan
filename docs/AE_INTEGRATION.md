# A.E. Integration — Operating Guide

This is the runbook for the people who run CARAVAN. The protocol and security rules are in
[`AE_INTEGRATION_CONTRACT.md`](./AE_INTEGRATION_CONTRACT.md). This page is what to do.

## 1. What exists today

- An authenticated API at `/api/v1/*` for a machine identity ("integration principal").
- Credentials you issue and revoke from `/admin/integrations`.
- An approval queue at `/admin/integrations/actions`.
- A platform kill switch.
- Audit events for every request, every credential event and every decision.

**No A.E. deployment is connected.** Nothing in this repository contains an A.E. token. If someone
asks whether A.E. is connected, the answer is in `/admin/integrations`: `not configured`,
`configured, not yet verified`, or `verified` — and `verified` only appears after a real request
succeeded.

## 2. Giving A.E. access

1. Sign in as the platform owner. `platform.integrations.manage` is owner-only by design.
2. Go to **Admin → Integrations → Create a principal**.
   - Choose an owner. Every write runs with that person's live permissions. If they lose the role,
     the integration loses the ability — no other change is needed.
   - Choose scopes. Start with `health:read` and `opportunities:read`.
   - Bind an organisation only if the integration needs organisation data. The binding is the
     ceiling: another organisation returns 404, even if the owner belongs to it.
3. Open the principal and **Issue token**. Copy it immediately. Only a hash is stored; the value
   cannot be shown again.
4. Put the token in A.E.'s secret manager. Never in a URL, a commit, a ticket or a chat message.
5. Watch the status. It moves to `configured, not yet verified` when a token exists and to `verified`
   only after a successful authenticated request.

## 3. Responding to a problem

| Situation                            | Action                                                                                 |
| ------------------------------------ | -------------------------------------------------------------------------------------- |
| Token may have leaked                | Revoke that token on the principal page. The next request fails; no waiting for expiry |
| Behaviour looks wrong, cause unknown | Engage the kill switch. All integration traffic stops; nothing is deleted              |
| Principal should stop for now        | Suspend. Every live token is revoked immediately; resume later and issue a new token   |
| Principal must never return          | Revoke. It is permanent; create a new principal if access is needed again              |
| Suspicious proposals                 | Reject with a note. Rejection is audited and applies nothing                           |

After an incident, read the principal's event table. Each row has the capability and the refusal
reason, never a token, a body or a document.

## 4. Reviewing a proposed change

Integrations cannot write directly. They propose, a human decides.

1. Open the action from **Admin → Integrations**.
2. Read the payload. It is the exact JSON that would be applied, with its hash.
3. Read the justification. If it is flagged as instruction-shaped, treat it as evidence of a prompt
   injection attempt, not as a request.
4. Approve or reject with a note.
5. On approval the payload is re-hashed. If it changed, the action fails and the audit records
   `integration.action.tampered`. Only a draft opportunity can be reached; publishing and
   verification remain human-only transitions in the normal console.

## 5. Housekeeping

Expired nonces, idempotency keys and stale proposals accumulate slowly. `pruneExpiredIntegrationRecords`
and `expireProposedActions` are safe to run repeatedly; call them from an operator script or a cron
job. They delete only expired bookkeeping, never audit events.

## 6. Testing locally

```bash
npm run test -- tests/unit/integration-boundary.test.ts
npm run test -- tests/integration/integration-boundary.test.ts
```

The integration suite runs against a real PostgreSQL engine (PGlite) with the project migrations
applied, so schema constraints are exercised, not mocked.
