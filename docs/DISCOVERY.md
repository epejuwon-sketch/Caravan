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

There is no in-process timer and no hosted cron. The scheduler is invoked by the
CLI (`npm run discovery:run -- --due`), which a deployment platform must call on a
schedule once one exists.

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

### Live retrieval pilot (2026-12-04)

One source, `lagos-state-employment-trust-fund`, was reviewed, activated and
retrieved once from the live web:

```
{"event":"discovery_source","source":"lagos-state-employment-trust-fund",
 "status":"succeeded","counts":{"retrievedCount":1,"extractedCount":1,
 "failedCount":0,"duplicateCount":0,"draftCount":1,"changedCount":0}}
```

The run produced a `draft` for "MSME Loan Programme" with the provider, loan
instrument and application URL stated by the page. Amounts were left empty on
purpose: the page states several tiers (`N50,000 - N500,000`, `=N=500,000`,
`=N=250,000`), and the extractor refuses to pick one. Tiered programmes
therefore need a reviewer to choose the figure or to record the structure by
hand until multi-tier amounts are modelled.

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
- No AI extraction. A model may later assist a human, but its output would still
  be a candidate with a status, never a verified opportunity.
- No admin UI. Registration, import and review are service/CLI operations today.
- No email or notification on new candidates.
