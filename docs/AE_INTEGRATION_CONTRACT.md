# CARAVAN ↔ A.E. Integration Contract

Status: **implemented at the CARAVAN boundary in milestone 13.** The API, credentials, scopes,
approval workflow, kill switch and audit trail exist and are tested. **A.E. itself is not connected.**
No A.E. deployment holds a token from this repository, and no screen claims a live link. The
administration console reports `not configured` until a principal exists, and
`configured, not yet verified` until a real authenticated request has succeeded.

## 1. Boundary

```
A.E.  ──HTTPS──▶  Authenticated CARAVAN API  ──▶  CARAVAN services  ──▶  PostgreSQL
```

Rules, all enforced by construction:

- A.E. never receives database credentials, a connection string, or network access to PostgreSQL.
  No code path hands one out.
- A.E. never imports CARAVAN code and never runs inside CARAVAN's runtime.
- CARAVAN never reads A.E.'s database or internal state. Every exchange is an HTTP request.
- CARAVAN remains the system of record for opportunities, organisations, applications and audit
  history. A.E. can read a bounded projection and can _propose_ changes; it cannot write directly.

## 2. Identity: the integration principal

A machine identity is not a person. It is a row in `integration_clients` with:

| Field                        | Meaning                                                                              |
| ---------------------------- | ------------------------------------------------------------------------------------ |
| `slug`, `name`               | Stable identifier used in the audit trail                                            |
| `owner_user_id`              | The staff member whose **live** permissions every write is executed with             |
| `organisation_id`            | Optional single organisation binding; when set, organisation reads are limited to it |
| `scopes`                     | Fixed allowlist from `INTEGRATION_SCOPES`; a principal cannot invent a scope         |
| `status`                     | `active`, `suspended`, `revoked`                                                     |
| `last_successful_request_at` | Set only by a real, authenticated, successful request                                |

`platform.integrations.manage` is **owner-only**. A platform administrator cannot create a
principal, issue a token or release the kill switch. A compromised admin session must not be able to
mint a machine credential.

### Why an owner, not a role

A principal does not carry a role, and it cannot apply anything itself. A human decides every
write, and the change executes as **that human**, through the ordinary service
(`createOpportunityDraft`, `updateOpportunity`), which re-checks their live permissions.

The owner still matters twice. Their identity is the attribution recorded on the proposal, and
`resolveOwnerActor` runs at approval time: if the owner has been suspended, deleted or deactivated,
the approval fails with `owner_inactive` and nothing is applied. Demoting or removing the owner
therefore stops the integration without anyone editing the integration record, and there is no
cached permission to go stale.

## 3. Credentials

| Property   | Implementation                                                                                  |
| ---------- | ----------------------------------------------------------------------------------------------- |
| Format     | `cvn_<12 hex prefix>_<43 base64url secret>`                                                     |
| Storage    | SHA-256 hash only. Plaintext is shown once, at issue time, and is not recoverable               |
| Lookup     | By unique prefix, then constant-time comparison of the hash                                     |
| Lifetime   | 1–365 days, default 90                                                                          |
| Narrowing  | A token may carry a subset of its principal's scopes; it can never widen them                   |
| Revocation | Per token, or in bulk when the principal is suspended or revoked; effective on the next request |
| Rotation   | Issue a new token, then revoke the old one; `rotated_from_token_id` records the lineage         |

Secrets live in environment configuration and each side's secret manager. Nothing is written to the
repository, a log, a URL or an error message.

## 4. Scopes and capabilities

The capability registry (`src/modules/integration/capabilities.ts`) is the complete allowlist. A
capability that is not in it does not exist, whatever a caller sends.

| Capability           | Method | Path                                      | Scope                | Data         |
| -------------------- | ------ | ----------------------------------------- | -------------------- | ------------ |
| `health.read`        | GET    | `/api/v1/health`                          | `health:read`        | internal     |
| `opportunities.list` | GET    | `/api/v1/opportunities`                   | `opportunities:read` | public       |
| `opportunities.read` | GET    | `/api/v1/opportunities/{id}`              | `opportunities:read` | public       |
| `organisations.read` | GET    | `/api/v1/organisations/{id}`              | `organisations:read` | internal     |
| `applications.list`  | GET    | `/api/v1/organisations/{id}/applications` | `applications:read`  | confidential |
| `documents.list`     | GET    | `/api/v1/documents`                       | `documents:read`     | confidential |
| `actions.propose`    | POST   | `/api/v1/actions`                         | `actions:propose`    | internal     |

Every non-GET capability has `requiresApproval: true`. There is no capability that publishes,
verifies, deletes, pays, changes a permission or returns document bytes.

## 5. Request protocol

| Header                 | Required | Notes                                                    |
| ---------------------- | -------- | -------------------------------------------------------- |
| `Authorization`        | yes      | `Bearer <token>`                                         |
| `X-Caravan-Timestamp`  | yes      | ISO-8601 or epoch. Must be within ±5 minutes             |
| `X-Caravan-Nonce`      | yes      | 16–128 chars, unique per principal for the skew window   |
| `X-Caravan-Request-Id` | no       | Correlation id; echoed and recorded. Generated if absent |
| `Idempotency-Key`      | for POST | 8–128 chars; one stored outcome per key, 24 hours        |
| `Content-Type`         | for POST | `application/json`; body limit 64 KiB                    |

Check order, all server-side:

1. Kill switch → `503`
2. Bearer present and well formed → `401`
3. Token exists and hash matches → `401`
4. Token not revoked, not expired → `401`
5. Principal not revoked, not suspended → `403`
6. Timestamp inside skew, nonce well formed → `401`
7. Capability exists, enabled, scope held → `404` / `403`
8. Rate limit (global 600/min, plus per capability) → `429` with `Retry-After`
9. Nonce single-use → `409`

## 6. Proposed actions: how a write happens

1. A.E. sends `POST /api/v1/actions` with a capability, a payload and a justification.
2. CARAVAN validates the body against a strict schema. Unknown fields and authority-bearing fields
   (`role`, `permission`, `status`, `approved`, `token`, …) are rejected and audited.
3. The payload is hashed with a deterministic canonicalisation. The row stores the hash and the JSON.
   **Nothing is applied.**
4. A human with `platform.integrations.manage` opens `/admin/integrations/actions/{id}`, reads the
   payload and justification, and approves or rejects.
5. On approval the payload is re-hashed. A mismatch marks the action `failed` and audits
   `integration.action.tampered` — altered content is never applied.
6. Execution runs as the approver through the ordinary service, so their live permissions are
   checked again. Only a `draft` opportunity can be reached.
7. Expiry is 72 hours. Approvals cannot be replayed: a decided action is never pending again.

Two action types exist:

- `opportunity.draft.create` — creates a new draft. It cannot express a publication or verification.
- `opportunity.draft.update.propose` — patches a whitelisted set of descriptive fields on a draft.

## 7. Error envelope

```json
{ "error": { "code": "insufficient_scope", "message": "…", "requestId": "…" } }
```

Messages state what the caller must do. They never name an internal check, a table, a stack frame or
a record the caller cannot already see. Every refusal is audited with the precise reason. Responses
carry `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` and a restrictive CSP.

## 8. Health and honest status

`GET /api/v1/health` answers only after authentication and reports what it measured:

```json
{ "status": "ok", "database": "ok", "integrationPrincipal": "active", "principal": "ae-production" }
```

`deriveIntegrationStatus` produces one of: `not_configured`, `configured_unverified`, `verified`,
`suspended`, `revoked`, `unavailable`. `verified` requires a recorded successful request. A stored
credential is never treated as evidence of a working link.

## 9. Containment

| Control              | Effect                                                                       |
| -------------------- | ---------------------------------------------------------------------------- |
| Token revocation     | The next request fails; no expiry wait                                       |
| Principal suspension | Immediate; every live token is revoked in the same operation                 |
| Principal revocation | Permanent; the record cannot be resumed, only replaced                       |
| Kill switch          | Platform-wide; refuses every request before any business table is read       |
| Rate limits          | Per principal and per capability                                             |
| Replay guard         | Nonce stored per principal with a bounded TTL                                |
| AI containment       | Instruction-shaped text is flagged, never executed; authority fields refused |

The kill switch does not delete evidence. It stops traffic so the incident can be reviewed.

## 10. What is not done here

- No A.E. deployment is connected. No token is stored for one.
- No OAuth 2.0 client-credentials flow. Tokens are opaque bearer credentials issued by CARAVAN. An
  OAuth layer can be placed in front without changing the capability surface.
- No outbound webhooks from CARAVAN to A.E.
- No refresh tokens; rotation is issue-then-revoke.

## 11. Verification status

Covered by tests: token format and hashing, constant-time comparison, revocation and expiry, scope
narrowing and widening refusal, kill switch, suspension and permanent revocation, nonce replay,
timestamp skew, organisation isolation (404 for a foreign organisation even when the owner belongs to
it), draft-only proposal targeting, approval, rejection, tamper detection, replay of an approval,
expiry, idempotent proposal replay, and that no token value reaches the audit trail.

Not covered by automated tests: the thin route wrapper in `src/modules/integration/route.ts` against a
live Next.js server. It is exercised by the production build and the type checker only.
