# CARAVAN ↔ A.E. Integration Contract

Status: **design only.** No endpoint, credential or connection exists in milestone 1, and no screen
claims a connection. Implementation belongs to milestone 13.

## 1. Boundary

```
A.E.  ──HTTPS──▶  Authenticated CARAVAN API  ──▶  CARAVAN services  ──▶  PostgreSQL
```

Rules:

- A.E. never receives database credentials, a database connection string, or network access to the
  database.
- A.E. never imports CARAVAN code or runs inside CARAVAN's runtime.
- CARAVAN never reads A.E.'s database or internal state. All exchange goes through the API.
- CARAVAN remains the system of record for opportunities, organisations, applications and audit
  history.

## 2. Authentication

| Requirement           | Design                                                                                                                 |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Client authentication | OAuth 2.0 client credentials (or an equivalent signed service token) issued per integration instance                   |
| Token lifetime        | Short-lived access tokens (target ≤ 15 minutes) plus a refresh/reissue path                                            |
| Storage               | Client secret stored only in the CARAVAN secret manager and A.E.'s secret manager; never in source, logs or URLs       |
| Revocation            | Immediate revocation of an integration client; revocation must take effect on the next request, not after token expiry |
| Rotation              | Secret rotation without downtime; old secret valid only for a defined overlap window                                   |
| Transport             | HTTPS only; certificate validation on both sides                                                                       |

Tokens are bound to an **integration principal**, not to a human. The integration principal has
its own record, audit identity (`actor_type = 'integration'`) and explicit scopes.

## 3. Scopes

Read-only by default. Scopes are granted per integration and reviewed by a CARAVAN administrator.

| Scope                 | Allows                                                    |
| --------------------- | --------------------------------------------------------- |
| `opportunities:read`  | List and read published, verified opportunities           |
| `organisations:read`  | Read the organisation context the grant is limited to     |
| `applications:read`   | Read applications within the granted organisation context |
| `documents:read`      | Read document metadata (never file bytes)                 |
| `audit:read`          | Read audit events for the granted organisation context    |
| `actions:propose`     | Create _proposed actions_ for human approval              |
| `opportunities:write` | Create or update draft opportunities (never publish)      |

Publishing, verification, user management, billing and credential management are **not**
delegable to an integration.

## 4. Identity and ownership context

Every request must carry explicit context:

- `X-Caravan-Organisation-Id` when the operation is organisation-scoped, and the token must be
  granted for that organisation. CARAVAN validates membership scope server-side; the header is a
  request, not a permission.
- `X-Caravan-Request-Id` for correlation, echoed in the response and recorded in the audit trail.
- `Idempotency-Key` for every non-GET request.

A request without valid context is rejected with `403`, never silently widened.

## 5. Planned API surface (v1)

| Method | Path                                      | Scope                 | Notes                                                          |
| ------ | ----------------------------------------- | --------------------- | -------------------------------------------------------------- |
| GET    | `/api/v1/integrations/health`             | token                 | Returns real dependency status; see §8                         |
| GET    | `/api/v1/opportunities`                   | `opportunities:read`  | Cursor pagination, max 100 per page, published + verified only |
| GET    | `/api/v1/opportunities/{id}`              | `opportunities:read`  | Includes verification status and source attribution            |
| GET    | `/api/v1/organisations/{id}`              | `organisations:read`  | Organisation-scoped                                            |
| GET    | `/api/v1/organisations/{id}/applications` | `applications:read`   | Organisation-scoped, no document contents                      |
| POST   | `/api/v1/opportunities/drafts`            | `opportunities:write` | Creates a draft; verification and publication stay human       |
| POST   | `/api/v1/actions`                         | `actions:propose`     | Creates a proposed action for human approval                   |

## 6. Proposed actions (sensitive writes)

Sensitive writes are never executed directly by an integration. Instead:

1. A.E. creates a **proposed action** describing the change and its justification.
2. CARAVAN stores it with `status = 'pending'`, the integration principal and the target record.
3. A human with the required permission reviews and approves or rejects it in the CARAVAN UI.
4. Approval executes the change through the normal application service, producing the normal audit
   events; rejection records the decision and reason.

Proposed actions expire if unreviewed beyond a configured window.

## 7. Validation and reliability

- Request and response bodies validated with shared Zod schemas; unknown fields rejected.
- Consistent error envelope: `{ error: { code, message, requestId } }` with no internal detail.
- Rate limits per integration client, separate from user limits.
- Timeouts and retry-safe semantics: `GET` idempotent; `POST` protected by `Idempotency-Key`.
- Pagination is cursor-based; no unbounded exports.
- Breaking changes require a new API version.

## 8. Health and honest status

`/api/v1/integrations/health` reports:

```json
{
  "status": "ok | degraded | down",
  "database": "ok | error",
  "integrationPrincipal": "active | revoked",
  "lastSuccessfulRequestAt": "ISO-8601 | null"
}
```

The administration UI may display "connected" only after a real, successful, authenticated request
has been observed for that integration. Until then it must display "not configured" or
"configured, not yet validated". A stored credential is not evidence of a working connection.

## 9. Audit trail

Every integration request records an audit event with `actor_type = 'integration'`, the integration
principal, the action, the entity, the organisation context, the request id and sanitised metadata
(no request bodies containing personal data). Credential issue, rotation and revocation are audited
too.

## 10. Security checklist for milestone 13

- [ ] Integration principals and scopes persisted and manageable by administrators
- [ ] Token issue, refresh and revocation implemented and tested, including revocation latency
- [ ] Scope enforcement tested per endpoint, including cross-organisation attempts
- [ ] Request/response validation and error envelope implemented
- [ ] Rate limiting and idempotency implemented
- [ ] Proposed-action workflow with human approval and expiry
- [ ] Audit events for every request and every credential event
- [ ] Health endpoint reports real dependency state
- [ ] Documentation and runbook published; no "connected" status without validation
