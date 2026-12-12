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

## The floating assistant (milestone 12, commercial launch 04)

`src/components/auriela/floating-assistant.tsx` is a launcher and panel mounted once in the root
layout by `floating-assistant-mount.tsx`. It is an entry point, not a second assistant: the panel
calls `askAurielaInlineAction`, which runs the same `answerQuestion` pipeline — rate limit, allowance
reservation, retrieval, provider call, answer validation, persistence and audit. The only difference
from the `/auriela` page is that the action returns the turn instead of redirecting, so a visitor can
ask from the catalogue page without losing the page they were reading.

What the panel will and will not do:

- The first successful turn creates a conversation; later turns send its id, so the transcript
  accumulates in one stored conversation and "Open full conversation" links to `/auriela/{id}`.
- Signed out: the panel explains that searching the catalogue is free and offers sign-in. There is
  no anonymous turn, because a turn must be charged to a plan.
- Provider not configured, unsupported, or missing a credential: the panel names the reason, states
  that nothing is simulated, and links to the catalogue. The composer is not rendered.
- Allowance exhausted: the panel prints the server's message plus the authoritative `used`/`limit`
  from the counter that charged the turn, and links to plan comparison when an upgrade would help.
- Remaining turns come from `ChatOutcome.allowance`, which is the counter the reservation wrote, not
  a client-side guess.
- "Try asking" offers example _questions_, never example opportunities.
- Answers render through the same `AnswerBlocks` as the full page, so verified facts, source quotes,
  suggestions and unknowns stay separately labelled, and every citation links to
  `/opportunities/{slug}`.
- The panel is hidden on `/auriela*` (the assistant already is the page) and on the sign-in,
  registration, reset and verification forms, where it would only compete with the form.

Accessibility: the launcher is a `button` with `aria-expanded`/`aria-controls`, the panel is a
`role="dialog"` labelled by its heading, opening moves focus to the question box, Escape closes it and
returns focus to the launcher, and the launcher sits above the bottom safe area
(`bottom-[calc(1rem+env(safe-area-inset-bottom))]`). On narrow screens the panel is a full-width sheet
capped at 85vh; from `sm` it is a 26rem card in the corner.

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
  `auriela.spec.ts` also covers the floating panel's signed-out prompt, its honest provider state,
  Escape/focus behaviour, its absence on `/auriela`, and its layout at 390×844. The provider suite
  asks a question from `/opportunities` and asserts the answer, the real record link, the stored
  conversation link and the remaining-turns figure.

A stubbed provider proves the adapter, validation and rendering work. It says nothing about whether
a real provider is reachable from a given deployment; only `AURIELA_PROVIDER` plus a working
credential and a successful live call can show that.
