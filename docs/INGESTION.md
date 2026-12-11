# Ingestion and source provenance

Milestone 5 adds the path from a funding provider's own publication to a CARAVAN record. The
governing rule is simple: **nothing enters the catalogue because a machine produced it.** Retrieval
collects what a source states, extraction copies it, and a human decides what becomes an opportunity.

## Modules

| Module                                | Responsibility                                                            |
| ------------------------------------- | ------------------------------------------------------------------------- |
| `src/modules/sources/service.ts`      | Source registry: create, edit, verify, activate, list.                    |
| `src/modules/sources/validation.ts`   | Zod schemas for source input and candidate review.                        |
| `src/modules/ingestion/url-safety.ts` | Host policy: public http(s) only, no private/loopback/link-local targets. |
| `src/modules/ingestion/retrieval.ts`  | Bounded HTTP retrieval with status, headers and byte accounting.          |
| `src/modules/ingestion/extract.ts`    | JSON feed, RSS/Atom and HTML-link extraction into `ExtractedRecord`.      |
| `src/modules/ingestion/duplicates.ts` | Fingerprints and advisory duplicate scoring.                              |
| `src/modules/ingestion/jobs.ts`       | Job queue: enqueue, claim, run, cancel, due-source selection.             |
| `src/modules/ingestion/review.ts`     | Review queue: list, inspect, import, merge, reject.                       |
| `src/modules/ingestion/pipeline.ts`   | One staff-facing vocabulary for pipeline stages.                          |

## Data

- `opportunity_sources` — the provenance record: exact URL, provider, country, access method,
  minimum interval, verification state and the HTTP validators used for conditional requests.
- `source_verifications` / verification columns — who verified the source, how, when, with evidence.
- `source_retrievals` — one row per attempt: outcome, HTTP status, bytes, duration, error text.
- `ingestion_jobs` — queue rows with attempt counts and terminal status.
- `ingestion_candidates` — the review queue: the extractor's record, its confidence, missing fields,
  duplicate suggestions, status and the opportunity it produced.

## Provenance rules

1. A source must be verified before it can be marked official; changing its URL clears both the
   verification and the official flag (the evidence described the old URL).
2. Every opportunity created by ingestion carries `sourceId`. Publication is blocked without one.
3. A promoted candidate becomes an ordinary **draft**. It still needs eligibility, verification and
   approval, exactly like a manually entered record.
4. Extraction copies; it does not infer. Amounts, currencies and deadlines that the source does not
   state stay blank and are listed in `missingFields`.
5. Candidate rows are never deleted after a decision. Rejected and merged records remain for audit.

## Retrieval safety

- Only `http` and `https` are allowed; credentials in URLs, fragments and non-standard ports are
  rejected by validation.
- Every hostname is resolved and checked against private, loopback, link-local, multicast and
  reserved ranges. The resolved address is then pinned for the connection, so DNS rebinding cannot
  redirect the request between the check and the socket.
- Redirects are not followed: a 3xx response is recorded and surfaced, not chased to an unknown host.
- Response size and total duration are capped, `accept-encoding: identity` keeps byte accounting
  honest, and error text is redacted before it is stored.
- `304 Not Modified` is recorded as `not_modified` and produces no records.

## Operating it

Staff UI:

- `/admin/sources` — registry, filters, verification state.
- `/admin/sources/new`, `/admin/sources/[id]` — create, edit, verify, run now, activate/deactivate.
- `/admin/ingestion` — review queue with duplicate hints.
- `/admin/ingestion/[id]` — one record: import as draft, merge into an existing opportunity, reject.

Scheduled retrieval, because CARAVAN has no background worker:

```bash
npm run ingest:run -- ops@example.com --limit 5
npm run ingest:run -- ops@example.com --source <source-id> --dry-run
```

The operator account must hold `platform.ingestion.run`, so every scheduled run is attributable to a
real person and every job is written to the audit log.

## Testing

- `tests/unit/ingestion-url-safety.test.ts` — host policy, IPv4/IPv6 ranges, redirect and scheme rules.
- `tests/unit/ingestion-retrieval.test.ts` — status handling, `304`, size and timeout limits, redaction.
- `tests/unit/ingestion-extract.test.ts` — JSON/RSS/HTML extraction, missing-field honesty, caps.
- `tests/unit/ingestion-duplicates.test.ts` — fingerprints, duplicate scoring, permission matrix.
- `tests/integration/sources.test.ts` — registry lifecycle, verification invalidation, access control.
- `tests/integration/ingestion.test.ts` — run → candidate → import/merge/reject → lifecycle to publish.
- `tests/e2e/ingestion.spec.ts` — registry and review UI with a real database (`E2E_DATABASE_URL`).

No test reaches the public internet. Retrieval is exercised with injected transports, and the browser
suite asserts that an unreachable source is reported as a failure with nothing queued.
