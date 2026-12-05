# ULTRON read-only feed

CARAVAN stays independent. ULTRON is an optional private command centre that
reads the published catalogue. It has no write path, no applicant data and no
access to documents.

## Endpoint

```
GET /api/v1/integrations/ultron/opportunities?limit=25&offset=0&country=GB
Authorization: Bearer <ULTRON_SERVICE_TOKEN>
```

| Query     | Meaning                              |
| --------- | ------------------------------------ |
| `limit`   | Page size, 1–50. Default 25, clamped |
| `offset`  | Rows to skip. Default 0              |
| `country` | ISO country code filter, upper-cased |

Response:

```json
{
  "ok": true,
  "data": {
    "scope": "opportunities.read",
    "total": 0,
    "limit": 25,
    "offset": 0,
    "items": [
      {
        "id": "uuid",
        "slug": "opportunity-slug",
        "title": "…",
        "provider": "…",
        "summary": "…",
        "type": "grant",
        "opensAt": "2026-12-01T00:00:00.000Z",
        "closesAt": "2027-02-03T11:00:00.000Z",
        "rollingDeadline": false,
        "currency": "GBP",
        "amountMin": null,
        "amountMax": 500000000,
        "amountFixed": null,
        "lastCheckedAt": "2026-12-02T09:15:00.000Z",
        "publishedAt": "2026-12-02T10:00:00.000Z"
      }
    ]
  },
  "requestId": "…"
}
```

Amounts are minor units (kobo, pence). A null amount means the funder states a
share, a range or nothing — it is not zero.

## Authentication and revocation

| Concern                     | Implementation                                                                                                          |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Credential                  | `ULTRON_SERVICE_TOKEN`, a single deployment secret, minimum 32 characters                                               |
| Comparison                  | Constant-time, against a `Bearer` header                                                                                |
| Not configured              | `503 NOT_CONFIGURED` — the integration is off, not open                                                                 |
| Wrong or missing credential | `401 UNAUTHORIZED`                                                                                                      |
| Scope                       | `opportunities.read` only; no scope parameter is accepted                                                               |
| Rate limit                  | 60 requests per minute per credential, separate from user limits                                                        |
| Revocation                  | Rotate or unset the variable and redeploy; no token cache exists                                                        |
| Audit                       | Every successful call writes `integration.ultron.feed_read` with the credential id, scope, page size and country filter |

The credential is checked before the database is read, so a caller without the
secret cannot use this endpoint to probe the catalogue or its size.

## What is deliberately absent

- No drafts, no records under review, no unpublished state.
- No applicant, organisation, application, document or payment data.
- No webhooks yet. The specification allows signed, replay-protected webhooks;
  they are a separate prompt and are not implemented here.
- No metrics endpoint yet. `metrics.read` is a separate scope and would return
  aggregates only.

## Tests

| Test                                   | What it proves                                                    |
| -------------------------------------- | ----------------------------------------------------------------- |
| `tests/unit/ultron-credential.test.ts` | unset, short, missing, wrong and correct credentials              |
| `tests/api/ultron-feed.test.ts`        | 503 when unconfigured, 401 when the secret is wrong               |
| `tests/db/ultron-feed.test.ts`         | published rows only, field allow-list, page clamp, country filter |
