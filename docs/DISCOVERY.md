# Discovery and ingestion (P07)

Discovery finds funding opportunities on registered official sources and turns
them into **candidates** and, at most, **draft opportunities**. It cannot verify,
publish, update or delete an opportunity, and it never treats a match as a
reason to change an existing record.

```
registered source ──fetch──▶ connector ──▶ extractor ──▶ candidate ──dedupe──▶ draft
                                                                 │
                                                                 └──▶ match (pending review)
```

Every write is attributable to a run (`discovery_runs`) and to the URL that was
read (`discovery_candidates.original_url`). Observations are immutable: the
change log and the per-run error log reject `UPDATE` and `DELETE`.

## 1. Boundary

`systemContext("discovery")` is the narrowest internal purpose. It may:

- read and update the source registry's own attempt timestamps;
- create a provider with `verification_status = 'unverified'`;
- create a draft opportunity, a **pending** source and **pending** evidence claims;
- write candidates, changes, matches and run logs.

It may not accept a source, verify or publish an opportunity, update a draft or
a provider, read evidence, record a source check, or resolve a duplicate. Those
are reviewer or administrator actions. Tests in
`tests/db/discovery-security.test.ts` assert each denial.

## 2. Source registry

`discovery_sources` holds one row per publisher page or feed. A source carries:

| Field                      | Meaning                                                            |
| -------------------------- | ------------------------------------------------------------------ |
| `base_url`                 | The page or feed the run starts from (http(s), no credentials)     |
| `retrieval_method`         | `html`, `rss`, `atom`, `json_feed`, `xml`, `text`                  |
| `strategy`                 | `listing_page`, `single_page`, `feed_items`                        |
| `allowed_domains`          | The only hosts the run may fetch, subdomains included              |
| `polling_interval_minutes` | Minimum gap between attempts                                       |
| `reliability`              | `official_primary`, `official_secondary`, `third_party`, `unknown` |
| `status`                   | `active`, `paused`, `retired`                                      |

Registration is an administrator action (`registerSource`), and the base URL
must be inside the source's own allow-list. An automated run can never widen the
allow-list. `docs/DISCOVERY_SOURCE_POLICY.md` describes how a source is chosen.

## 3. Retrieval

`createNodeHttpClient` + `createFetcher` implement a deliberately narrow HTTP
client:

- HTTPS only; plain `http` is refused unless a caller opts in (the fetcher never
  does), as are URLs with credentials or a non-default port.
- Every hop, including each redirect, is validated: scheme, port, allow-list,
  literal address, then DNS. The **resolved address is pinned** for the request,
  so a second DNS answer cannot redirect the connection to a private network.
- Loopback, private, link-local, CGNAT, multicast, unique-local and
  IPv4-mapped-IPv6 addresses are refused, as are `localhost`, `.internal`,
  `.local` and metadata hostnames.
- Redirects are capped; each one is re-validated.
- Bodies are capped in bytes and streams are destroyed past the cap.
- Only `text/html`, `text/plain`, `application/xml`, `application/rss+xml`,
  `application/atom+xml`, `application/json` and `+xml`/`+json` suffixes are
  accepted.
- `robots.txt` is read once per origin when enabled; a disallowed path fails.
- Retries use bounded exponential backoff and only for network errors, timeouts
  and 5xx. A 4xx is returned, not retried.

## 4. Connectors

| Method + strategy                           | Behaviour                                                                                                           |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `rss` / `atom` / `json_feed` + `feed_items` | Parses items into documents; each item page is fetched when its host is allowed, otherwise the item summary is used |
| `html` + `listing_page`                     | Follows links whose text looks like a programme (`grant`, `fund`, `apply`, `fellowship`, …)                         |
| any + `single_page`                         | Treats the retrieved page itself as the document                                                                    |
| `xml`                                       | Sitemap-style `<loc>` lists, or feed detection                                                                      |

The XML reader is hand-written and bounded: elements, attributes, text, CDATA,
comments and five entities, no namespaces, no DTD processing and **no external
entities**. An `<!DOCTYPE ... [ <!ENTITY ...> ]>` is ignored, never expanded.

### Publisher rules

A registered source may have a publisher rule (`src/modules/discovery/publishers/`).
A rule describes how one publisher publishes opportunities: which URL paths are
programme pages, which are news, blog or sector shells, where the funding content
starts on the page, and how that publisher words tiers and rates. The rule is
selected by the source slug, so a new publisher is a new file plus a fixture, not
a change to the pipeline.

When a rule exists it **replaces** the generic link heuristic. A link is followed
only when the rule's URL patterns accept it; the generic "looks like a programme"
test is not applied, because the publisher's own URL structure is better evidence
than a keyword. Anchors, skip links and links back to the listing are still
refused. Every refused link is recorded as a `link_filtered` run error with its
URL, so a run states what it did not follow. Links are never fetched before the
allow-list check.

A rule may also name **hub** paths: a category page that lists several
programmes. A hub is classified `listing` and refused, because one page is not
one opportunity. On BOI, `/who-we-serve/msmes/` names fifteen products in its own
headings and states no amount; treated as a programme it produced a draft titled
"MSMEs". Splitting one page into several candidates is not supported yet
(roadmap P19.2a), so the hub is refused rather than guessed.

Each retrieved page then passes three checks before extraction:

1. **Page type** — a news, blog, sector, hub or corporate page is refused
   (`page_type_news`, `page_type_corporate`, `page_type_listing`). A press release
   about a partnership is not a funding opportunity.
2. **Content region** — the page must expose the funding region the rule names.
3. **Quality gate** (`assessCandidate`) — title, description, region, eligibility,
   deadline and application path are scored. A page that fails is stored as an
   `error` candidate with the failing checks in its extraction and a
   `quality_*` run error. It never becomes a draft.

A page that passes is still only a candidate. The rule decides what the page
_is_; a reviewer decides whether it is published.

## 5. Extraction and uncertainty

Extraction is deterministic and rule-based. There is no generative model in the
path. Every field is an `ExtractedField` with a status:

- `found` — the source states it, and the value was parsed unambiguously;
- `ambiguous` — the source states it in a form with more than one reading
  (`03/04/2026`, a mixed-currency award);
- `invalid` — the source states something that cannot be a value (`2026-02-31`);
- `not_stated` — the source does not state it.

Only `found` values reach a draft. A deadline is read only when the source labels
it ("deadline", "closes", "applications close", …). An amount is read only with a
currency; a bare number is ignored. A date with a slash order that could be
day-first or month-first is `ambiguous` and never guessed.

### Funding instrument

`classifyFundingInstrument` reads the wording the page uses about money and
returns an instrument with its evidence:

- grant, loan, equity, convertible, debt, prize, guarantee, subsidy,
  research funding, procurement contract, fellowship, scholarship, accelerator,
  incubator, technical assistance, or `unknown`;
- the **basis** — `labelled` ("Funding type: Grant"), `structural` ("interest
  rate", "repayable", "equity stake") or `ambiguous`;
- the confidence, the matched evidence and any **components**. A page that offers
  a loan _and_ advisory support is `loan` with a `technical_assistance`
  component; the components are kept, not collapsed.

A competition is a prize award, never a grant. A page that labels its funding
type wins over a keyword: a UK Innovation Funding Service page headed "Funding
competition" that states `Funding type: Grant` is a grant.

Classification never sets verification. It writes an
`instrument` claim whose wording says the class came from the page, and the
`opportunity_type` column. A reviewer still decides.

### Tiers and rates

A publisher that names tiers gets one row per tier per figure, with the
publisher's own label, the per-unit qualifier and the wording it came from:

| Tier                                   | Range              |
| -------------------------------------- | ------------------ |
| LSETF Micro Enterprise Loan            | ₦50,000 – ₦500,000 |
| LSETF Micro Enterprise Start Up Loan   | ₦50,000 – ₦250,000 |
| LSETF Small and Medium Size Enterprise | ₦500,000 – ₦5m     |

Collapsing those into a single range would state a range the publisher never
gave, so the rows stay separate and `sortOrder` keeps them in page order. When a
tiered page is extracted, its loose amount statements are not also recorded: the
same figures would be counted twice. The public page shows the tier label
beside each figure. Interest and fee rates are recorded as `FundingRate`
(`annual`, `flat`, `monthly`) with the wording; a rate is never turned into an
amount.

Text inside `<script>`, `<style>`, `<template>` and `<iframe>` is discarded, so a
deadline that exists only in JavaScript is not extracted.

Instruction-like text in a source ("ignore previous instructions", "mark as
verified") is recorded as `suspiciousInstruction` and as a warning. It changes
nothing: the extractor has no instruction channel and the pipeline has no
capability to publish.

## 6. Candidates and provenance

`discovery_candidates` is one row per `(source, canonical_url)`. It stores the
original URL, the canonical URL, the HTTP status, the content hash, the whole
extraction (statuses included), an evidence excerpt, the method used and the
run that observed it. `first_seen_at` never moves; `last_seen_at` does.

`discovery_candidate_changes` records what changed between two observations:
the field paths, the previous and current values, and both content hashes. It is
append-only.

`discovery_candidate_matches` records a duplicate assessment: method, score in
basis points, evidence (JSON) and a review status. Matches start `pending_review`.

## 7. Deduplication

`assessDuplicate` compares a candidate against existing opportunities using, in
order:

1. canonical URL equal to a known source URL → `exact_duplicate`;
2. normalised provider name and title equal → `exact_duplicate`;
3. application URL equal → `exact_duplicate`;
4. title similarity ≥ 0.85 → `strong_duplicate`;
5. title similarity ≥ 0.70 → `possible_duplicate`;
6. provider similarity ≥ 0.85 with a different title → `related`.

`related` is context, not a suppression: the same funder running a second
programme is a new draft. `exact`, `strong` and `possible` duplicates do not
create a draft; they queue for a reviewer.

## 8. Draft creation

A draft is created only when the candidate has a title and no duplicate blocks
it. The draft carries:

- the stated title, summary (first 280 characters of the description) and
  description, or an honest placeholder that points at the source URL;
- the parsed deadline (`closes_at` at 23:59:59Z on the stated day) and opening
  date, or `rolling_deadline` when the source says "rolling";
- money in minor units, only when the currency is stated;
- eligible countries, applicant categories and categories, filtered to the
  reference vocabulary so a foreign key cannot fail;
- `information_url` = the canonical source URL, `application_url` when stated;
- a **pending** source row with the URL, publisher, retrieval time, content hash
  and source reliability;
- **pending** evidence claims for each found field, with the excerpt and location.

Slugs are deterministic: `<provider>-<title>-<hash of canonical URL>`. Re-running
a source therefore produces the same slug, and an existing slug is treated as a
duplicate rather than a new record.

## 9. Runs

`discovery_runs` has one row per attempt: trigger, status, counts, start/finish
times and an error summary. `discovery_run_errors` records stage, code, message
and URL per failure.

Rules:

- one live run per source, enforced by a transaction that locks the source row;
- a run abandoned by a crashed process is reaped after 120 minutes;
- counts are `retrieved`, `extracted`, `failed`, `duplicate`, `draft`, `changed`;
- status is `succeeded`, `partial` (some documents failed), `failed` or `cancelled`.

## 10. Scheduling

`runDueSources` reaps stale runs, selects active sources whose polling interval
has elapsed and runs them one by one. It needs no global lock: the per-source
claim is transactional, so a second scheduler loses with `CONFLICT` and moves on.

There is no in-process timer: a web process that schedules itself runs twice
after a rolling deploy. Two entry points exist, and both call the same
`runDueSources`:

- `GET|POST /api/cron/discovery` for a hosted scheduler. It requires
  `DISCOVERY_SCHEDULER_SECRET` (32 characters or more) as a bearer token. With no
  secret set the route answers `503 NOT_CONFIGURED`; a wrong token is `401`. It
  never falls back to an open endpoint.
- `npm run discovery:run -- --due` for an operator.

Both are subject to the same rules: only `active` sources whose polling interval
has elapsed, only governance-approved sources, one live run per source, drafts
and never publications.

A platform cron entry is one line (Vercel shown; any scheduler that can send a
bearer token works):

```json
{ "crons": [{ "path": "/api/cron/discovery", "schedule": "0 5 * * *" }] }
```

Vercel sends `Authorization: Bearer $CRON_SECRET`, so set
`DISCOVERY_SCHEDULER_SECRET` to the same value. Elsewhere:

```bash
curl -fsS -X POST https://caravan.example.com/api/cron/discovery   -H "Authorization: Bearer $DISCOVERY_SCHEDULER_SECRET"
```

The response reports `due`, `started`, `skipped`, `failures` and each run's
counts. A scheduled run is recorded with `trigger = 'schedule'`, which is how the
admin console tells a working schedule from a configured one: until a scheduled
run completes, the console reads `CONFIGURED_NOT_YET_VERIFIED`.

### 10.1 Freshness

The console reports two counts, both from source rows:

- **due now** — active, and never attempted or the polling interval has elapsed;
- **overdue** — active, previously answered, and now two polling intervals late.

A failed run records the attempt, so a failing source is retried on its next
cadence rather than in a tight loop. A source that keeps failing is a governance
question, not a scheduler one: it stays `active` until a reviewer changes it.

## 11. Curated import

`importCuratedOpportunities` accepts a reviewer-prepared CSV or JSON file. Each
row must name the official page (`url`); the import then follows the same path as
a fetched page: candidate → dedupe → draft → pending source → pending claims.
`extraction_method = 'curated_import'` records that the data came from a person,
not a page.

CSV columns: `title`, `url` (required), `provider`, `summary`, `deadline`,
`opensAt`, `amount`, `currency`, `countries`, `applicantTypes`, `categories`,
`applicationUrl`. JSON accepts an array of the same objects, or `{ "rows": [...] }`.

An invalid row fails on its own and is reported; the rest of the file is still
imported, and the run is `partial`.

### 11.1 The committed register

`governance/opportunity-register.json` is the register CARAVAN maintains itself.
It is imported through a source of its own so that its provenance is visible in
`discovery_sources` rather than implied:

```bash
npm run source:govern -- seed --slug caravan-curated-register   # idempotent
npm run source:govern -- check --slug caravan-curated-register --url <url>
npm run source:govern -- transition --slug caravan-curated-register --to under_review
npm run source:govern -- transition --slug caravan-curated-register --to active
npm run discovery:run -- --source caravan-curated-register \
  --import governance/opportunity-register.json --dry-run
```

`seedCuratedRegisterSource` records terms and robots as permitted on the basis
of the committed file — the source fetches no page, so the register is the
evidence. The source is seeded with `config.importOnly = true`, and `runSource`
refuses any run of an import-only source, so a scheduled or manual run without
`--import` fails with a CONFLICT instead of crawling the file host. `tests/unit/opportunity-register.test.ts` checks every row against
`curatedRowSchema`, requires an `https` official URL, a provider, a summary and
an eligibility scope, and refuses a repeated URL.

### 11.2 Evidence gate before the review queue

```bash
npm run register:submit            # report
npm run register:submit -- --apply # queue the records that pass
```

A draft is queued only when it cites a source, carries `provider_identity` and
`programme_purpose` claims, states availability (a `deadline` or `opening_date`
claim, a `closes_at`, or wording that states the deadline as a rule), and has no
unresolved duplicate match. A missing amount is a warning: many funders state a
share of a fund rather than an award. Submission moves the record to
`pending_review`; verification and publication remain a reviewer's decision.

## 12. Partner adapters

`connectors/adapter.ts` defines `OpportunitySourceAdapter`: a pure
`toDocuments(payload, context)` conversion plus a descriptor. The registry is
empty. An adapter must not fetch, and must not bypass the allow-list, SSRF checks,
rate limits or provenance. Adding one needs a documented endpoint, the partner's
permission, real fixtures and a malformed-payload test.

## 13. Configuration

| Variable                   | Default               | Meaning                                                    |
| -------------------------- | --------------------- | ---------------------------------------------------------- |
| `DISCOVERY_ENABLED`        | `false`               | Master switch; a run refuses to start when false           |
| `DISCOVERY_ALLOW_NETWORK`  | `false`               | Outbound retrieval switch, separate from the master switch |
| `DISCOVERY_MAX_BYTES`      | 2 MiB                 | Body cap (clamped)                                         |
| `DISCOVERY_TIMEOUT_MS`     | 10 s                  | Per-request timeout (clamped)                              |
| `DISCOVERY_MAX_REDIRECTS`  | 3                     | Redirect cap (clamped)                                     |
| `DISCOVERY_MAX_RETRIES`    | 2                     | Retry cap (clamped)                                        |
| `DISCOVERY_RESPECT_ROBOTS` | `true`                | Read `robots.txt`                                          |
| `DISCOVERY_POLL_MINUTES`   | 1440                  | Default polling interval for new sources                   |
| `DISCOVERY_USER_AGENT`     | `CaravanBot/0.1 (+…)` | Identifying user agent                                     |

Discovery is off by default in every environment. Nothing in the test suite
reaches the public internet: the pipeline takes an injected fetcher.

## 14. Commands

```bash
npm run source:govern -- list
npm run source:govern -- seed
npm run source:govern -- review --slug example-foundation --terms permitted \
  --robots permitted --evidence https://example.org/terms --reason "Robots allows /programmes"
npm run source:govern -- transition --slug example-foundation --to under_review \
  --reason "Compliance review recorded; moving into review"
npm run source:govern -- activate --slug example-foundation
npm run source:govern -- deactivate --slug example-foundation --reason "Publisher asked us to stop"

npm run discovery:run -- --source example-foundation --dry-run
npm run discovery:run -- --source example-foundation --max-documents 5
npm run discovery:run -- --due --limit 5
npm run discovery:run -- --source curated-2027 --import file.csv --format csv
```

The command prints JSON with the run status and counts, and exits non-zero when
the run failed or was refused.

A `listing_page` source only fetches links that stay inside its `allowed_domains`.
A link that leaves them is refused before retrieval and counted in
`rejectedCount`, which is a policy decision, not a failure: the run can still
report `succeeded`.

`source:govern` is the only way a source moves in or out of `active`. A review
records the terms and `robots.txt` findings, the evidence URL that was read and
the reviewer's reason, in one transaction with an audit event. Activation then
refuses unless both findings are `permitted`. `seed` registers the Nigerian
source registry as `paused` sources; it never activates them.

### Re-deriving existing drafts (2026-12-05)

`npm run drafts:remediate` re-reads a draft's own page and prints the fields the
extractor now derives, so a fix in extraction can be applied to drafts that were
created before it. It is a dry run unless `--apply` is passed, it only touches
`draft` rows, and it refuses an opening date that is not before the closing date.

```
npm run drafts:remediate -- --source find-a-grant-uk
npm run drafts:remediate -- --source find-a-grant-uk --apply
npm run drafts:remediate -- --archive <draft-id> --reason "Not an opportunity" --apply
```

It requires `DISCOVERY_ALLOW_NETWORK=true`, because it fetches the page it
re-derives from.

**What it re-derives.** A publisher rule is applied when the source has one, and
a page that states several calls is read section by section using the draft's own
section key, so the draft is re-derived from the same text it was ingested from.
A draft whose section the page no longer carries is reported as
`section_not_found` and left alone.

**What it writes.** Only a value the page states now: a field the page no longer
states is left alone rather than cleared. The funding statement rows are treated
as one set — the page's tiers and figures replace the stored ones in a single
transaction — so a corrected figure never sits beside the statement it replaced.
Type, instrument and structure move together.

**What it refuses.** A record that has left the `draft` state (only `draft` and
`rejected` are editable), and a page whose opening date lands after its closing
date. Running the command twice changes nothing the second time.

### Live retrieval pilot (2026-12-04)

One source, `lagos-state-employment-trust-fund`, was reviewed, activated and
retrieved once from the live web:

```
{"event":"discovery_source","source":"lagos-state-employment-trust-fund",
 "status":"succeeded","counts":{"retrievedCount":1,"extractedCount":1,
 "failedCount":0,"duplicateCount":0,"draftCount":1,"changedCount":0}}
```

The run produced a `draft` for "MSME Loan Programme" with the provider, loan
instrument and application URL stated by the page. Amounts were left empty at the
time: the page states several tiers (`N50,000 - N500,000`, `=N=500,000`,
`=N=250,000`) and the extractor refused to pick one.

The LSETF publisher rule (added 2026-12-05) now reads those tiers individually
and records six figures — three tiers, each with a minimum and a maximum — with
the publisher's tier label, the per-person qualifier and the wording. The
opportunity's normalised amount columns are still left empty: a reviewer decides
what the headline figure is. The draft stays a draft.

Measured on the live pages on 2026-12-05:

| Publisher | Page                               | Page type     | Quality      | Draft                                |
| --------- | ---------------------------------- | ------------- | ------------ | ------------------------------------ |
| LSETF     | `/content/msme-loan-programme`     | programme     | passes, 0.94 | "MSME Loan Programme", 3 tiers       |
| BOI       | `/sustainability/adaptation-fund/` | programme     | passes, 0.94 | "Adaptation Fund", closes 2026-12-15 |
| BOI       | `/who-we-serve/msmes/`             | listing (hub) | refused      | none — a hub is not one opportunity  |

The Adaptation Fund page states no award amount and two procurement calls on one
page; it becomes one draft typed by the instrument the page states (partially
repayable, so `loan`, with `grant` recorded as a component). A reviewer decides
whether the two calls are one opportunity or two.

**Existing drafts are not re-derived.** Tiers are written when a draft is
created. A draft made before a publisher rule existed keeps the rows it was
created with, and `scripts/draft-remediate.ts` does not touch funding rows
(roadmap P19.2b).

### Governance manifest (2026-12-05)

Every activation decision is also written to a committed manifest,
`governance/source-governance.manifest.json`. The database remains the source of
truth at runtime; the manifest is how the same decisions come back after a
rebuild, a reseed or a new environment.

```bash
npm run source:manifest -- validate
npm run source:manifest -- plan          # exits 2 when an entry is refused
npm run source:manifest -- apply --confirm
npm run source:manifest -- apply --confirm --allow-partial
```

Each entry carries the publisher, the country, the domain allow-list, the
approved listing URL, the retrieval settings, the terms and `robots.txt`
findings with the URL that was read, the decision, and the review that justifies
it. `plan` writes nothing; it prints, per source, the current state, the target
state, the lifecycle path and the blockers.

`apply` is idempotent and safe to re-run: a second run reports every entry as
`unchanged` and writes nothing. It refuses to proceed when:

- the entry's `reviewedAt` is older than a review already recorded in the
  database, so a stale file cannot undo a newer decision;
- the review is older than `evidenceMaxAgeDays`, so activation is never based on
  evidence the file itself calls stale;
- the entry's domains differ from the source's registered allow-list, so the
  file cannot widen what may be fetched without a separate review;
- the source is not registered, or the lifecycle has no path to the target
  state;
- an entry would be approved on `prohibited` or `restricted` terms, or on a
  `robots.txt` that is not a robots file.

A refusal fails the run (`apply` exits non-zero) unless `--allow-partial` is
passed, which applies the safe entries and reports the refused ones. Approved
entries record a compliance review, an audit event and, when the retrieval
settings change, a retrieval-review row, so the database holds the same trail as
a CLI review.

The manifest never stores a credential: a key that looks like a secret is
refused, and unknown fields are rejected rather than silently dropped.

### Retrieval target

A run fetches `opportunities_url` when the source has one, and `base_url`
otherwise. `base_url` stays the publisher's identity; `opportunities_url` is the
page a reviewer approved. The URL is checked against the source's allow-list
before it is fetched, so a manifest cannot point a run at another host.

### Live retrieval pilots (2026-12-05)

| Source                              | Retrieved | Extracted | Drafts | Failed | Rejected |
| ----------------------------------- | --------- | --------- | ------ | ------ | -------- |
| `bank-of-industry`                  | 3         | 3         | 3      | 0      | 0        |
| `lagos-state-employment-trust-fund` | 1         | 1         | 1      | 0      | 0        |

Both runs were preceded by a governance review recorded through the manifest.
LSETF produced the "MSME Loan Programme" draft from the programme page itself;
its amounts stay empty because the page states several tiers, which is the
documented behaviour for a tiered programme.

BOI is active but its drafts are not publishable yet: the listing filter picks
news and navigation links (`Awards and Recognition`, a conference report) rather
than the product pages under `/sector/`, and one of them carries a spurious EUR
currency. The manifest therefore holds BOI at a weekly interval with that
restriction written down, and P19.2 adds the product-page rule.

## 15. Deliberately absent

- No recursive crawling. Only links that look like programmes are followed, and
  only from a registered page.
- No headless browser. Pages that render opportunities only in JavaScript are not
  readable; that is a known limitation, not a silent failure.
- No AI extraction that can stand on its own. A model may assist a reviewer
  (section 16), but its output is a suggestion with claims that must quote the
  page, and it can never verify or publish a record. The comparison helper
  (`discovery/intelligence/compare.ts`) diffs a model suggestion against the
  deterministic extraction for a reviewer to read; it writes nothing.
- No admin UI. Registration, import and review are service/CLI operations today.
- No email or notification on new candidates.

## 16. Evidence-assisted AI extraction

A model can read a fetched page and propose what it says, but only as evidence a
reviewer checks. The path is `src/modules/intelligence/` and it is off unless a
key is configured.

**What the model may return.** A suggestion — title, provider, summary, geography,
eligibility, amount and dates — plus claims. Every claim carries the sentence or
fragment it came from. `verifyClaims` locates that quote in the page text; a
claim whose quote is not there is dropped and counted in `droppedClaims`. A claim
that survives is labelled `explicit` (the page states it), `ambiguous` (it needs
interpretation) or `inferred` (the model concluded it). Only `explicit` sets
`evidenceVerified`; the other two are stored for a reviewer to weigh.

**What it cannot do.** Nothing in this path writes `verification_status`, a
publication, an expiry or a source check. It writes `ai_invocations` and
`ai_suggestions` only. A green AI run is not evidence that an opportunity is
real; a person still verifies it.

**Cost and limits.** Each call records the prompt version, the requested and
served model, token counts, attempts, latency and an estimated cost from the rate
card in `gemini/pricing.ts`. A model missing from the card is `COST_UNKNOWN`, and
the console counts those calls as unpriced rather than free. Before a call, the
service reads the rolling 24-hour usage from the database and refuses when the
request or spend ceiling is reached. Per-request limits clamp to safe maxima, so
a bad environment cannot lift them: 40,000 characters, 8,192 output tokens, 120
requests per minute, 50 per run, 2,000 requests and $1,000 per day.

**Configuration.** `GEMINI_API_KEY` (server-side only; never returned to a
browser), `GEMINI_MODEL_ID`, and the optional budget knobs in `.env.example`.
Without a key the console, the API and the evaluation harness all report
`NOT_CONFIGURED` and send no request.

**Operator console.** `/admin/intelligence` requires `platform.operate`. It shows
the configured state, model, prompt version, window spend, suggestion quality and
recent failures, and its test button makes exactly one real request and records
the outcome — a failure is shown as a failure, never as a pass. The button is
disabled while no key is configured.

**Evaluation.** `npm run intelligence:evaluate` runs the cases in
`governance/ai-evaluation-cases.json`, which reuse figures from the curated
register so a result can be compared with what a person recorded. Cases whose
source governance limits retrieval are marked `stored-only` and reported as
skipped rather than fetched. Output includes per-case agreement, dropped and
duplicate claims, latency and cost; it is written to `ai-evaluation-results.json`
(git-ignored) and never to an opportunity.

## 17. One page, several calls

Some publishers state more than one call on a single page. The Bank of Industry
Adaptation Fund page, for example, carries two concurrent Requests for
Expressions of Interest (EE1 and EE2), each with its own role, requirements,
closing time and application link. Treating the page as one record attaches one
call's facts to the other, so the rule — not the extractor — decides where one
call ends and the next begins.

**Declaring sections.** A publisher rule may set `sections`:

- `headingPattern` — the publisher's own heading text that starts a call
  (BOI: `Executing Entity N (EEN):`).
- `headingLevels` — the heading ranks that may carry it.
- `minSections` — below this count the page stays one record, so a publisher
  running a single call is unaffected.
- `minLength` — a section shorter than this is dropped rather than drafted.
- `includePreamble` — whether the text above the first heading is kept.

A section ends at the next heading of the same or a higher rank, so a trailing
"Enquiries" block is not read as part of the last call.

**What a section becomes.** One candidate, one draft, one pending source. The
candidate's identity is `(source, canonical URL, section key)`: the page URL is
the evidence, and the section key is what tells two calls apart. Re-observing the
page marks each candidate as a duplicate of its own record; it never merges the
calls or creates a third. Two records on one page are reported as `related`
(`same_page_different_call`) so a reviewer can see the link, and title similarity
is not computed across the section boundary because two calls on one page share
wording by construction.

**What the section keeps from the programme.** The instrument only. A facility
described as "partially repayable" and naming "Large Grants" is recorded as both
`loan` and `grant` on each call, because that is a fact about the programme.
Amounts, dates, eligibility and application links come from the call's own text;
a figure stated only in the programme narrative is `not_stated` for the call
rather than copied across.
