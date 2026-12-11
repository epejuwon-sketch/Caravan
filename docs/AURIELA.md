# AURIELA — funding intelligence

Milestone 6 adds AURIELA, CARAVAN's funding intelligence assistant. The governing rule is the
same as ingestion's: **the model explains records, it never becomes the record.** Answers are
assembled from retrieved, published, human-verified opportunities; every factual statement carries
the opportunity it came from, and the interface labels generated text apart from verified facts.

## Modules

| Module                                 | Responsibility                                                                |
| -------------------------------------- | ----------------------------------------------------------------------------- |
| `src/modules/auriela/contract.ts`      | Rules, limits, answer shape, availability report, provider interface.         |
| `src/modules/auriela/config.ts`        | Reads the provider configuration from the environment; no default credential. |
| `src/modules/auriela/retrieval.ts`     | Question → intent (terms, country, funding type, applicant type) → records.   |
| `src/modules/auriela/prompt.ts`        | Builds the grounded prompt; wraps untrusted data in explicit delimiters.      |
| `src/modules/auriela/answer.ts`        | Assembles and validates the answer against the records that were retrieved.   |
| `src/modules/auriela/gemini.ts`        | The HTTP adapter: timeout, bounded retries, error classification.             |
| `src/modules/auriela/chat.ts`          | One turn: rate limit, conversation, retrieval, provider call, persistence.    |
| `src/modules/auriela/conversations.ts` | Conversations and messages: ownership, access, deletion, audit.               |

## Retrieval

`deriveRetrievalIntent` is pure and unit tested. It extracts search terms (stopwords removed) plus
structured filters: country codes (names, demonyms and currencies), funding types and applicant
types. The query starts from `publicVisibilityConditions` — the same predicate the catalogue uses —
so a draft, unverified, deleted or expired record can never be cited. If the term query returns
nothing the filters-only query runs; if that also returns nothing, the answer says so.

## Match explanations (milestone 7)

When an applicant asks AURIELA to explain a match, the deterministic evaluation is computed first
and passed as `GroundedRequest.matchContext`: outcome, score, every verdict with its stated reason,
and the profile fields that would resolve the unknowns. The prompt renders it inside an
`EVALUATION` block and instructs the model not to recalculate, contradict or override it — the
model explains, the engine decides. Retrieval is by record id, so the explanation cannot drift to a
different programme, and `validateAnswer` still checks the answer against that single record.
`sanitizeUntrustedText` also strips frame markers, so record text cannot pretend a block ended.

## Answer shape

`AurielaAnswer` has five separately labelled blocks: `answer` (generated prose), `facts` (statements
tied to a `opportunityId`), `sourceNotes` (quoted from the stored description or eligibility text),
`suggestions` (advice, explicitly not a decision), and `unknowns` (what the record does not state).
`validateAnswer` re-checks every fact, note and citation against the retrieved records after the
provider returns, so a provider that invents an id or a citation loses it before storage.

## Availability and honesty

`getAurielaAvailability()` reports one of `provider_not_configured`, `provider_unsupported` or
`credential_missing`. When it is not available the interface says so and refuses the request; there
is no fallback provider and no demo answer. `/` shows the same state, so the landing page cannot
claim a working assistant that the environment cannot serve.

## Provider configuration

Server-side only. `AURIELA_PROVIDER=gemini` is the only implemented adapter.

| Variable              | Meaning                                                                          |
| --------------------- | -------------------------------------------------------------------------------- |
| `AURIELA_PROVIDER`    | `gemini`. Blank keeps AURIELA disabled. Unknown values are reported unsupported. |
| `AURIELA_API_KEY`     | Credential. Never sent to the browser, never logged.                             |
| `AURIELA_MODEL`       | Model id; defaults to `gemini-2.5-flash`.                                        |
| `AURIELA_TIMEOUT_MS`  | Per-request timeout (default 20000, max 120000).                                 |
| `AURIELA_MAX_RETRIES` | Retries after a retryable failure (default 2, max 5).                            |
| `AURIELA_BASE_URL`    | API host override; only for the local stub used by E2E tests.                    |

## Limits and cost

`RATE_LIMITS.aurielaMessage` allows 20 messages per user per 15 minutes; conversation creation is
capped at 15 per hour. Conversations hold at most 200 messages and at most 8 prior turns are sent as
context, each truncated. Every call is audited (`auriela.answer_generated`, `auriela.request_failed`,
`auriela.rate_limited`, `auriela.conversation_deleted`) without storing the prompt or the credential.

## Tests

- Unit: `tests/unit/auriela*.test.ts` cover intent derivation, prompt delimiters, citation
  validation, the adapter's error classification and the configuration reader.
- Integration: `tests/integration/auriela.test.ts` runs against PGlite and covers visibility,
  conversation isolation and audit rows.
- E2E: `tests/e2e/auriela.spec.ts` (no provider configured) and `tests/e2e/auriela-provider.spec.ts`
  (stub provider via `npm run test:e2e:auriela`) — the latter needs `E2E_DATABASE_URL`.
