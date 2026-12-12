# Analytics and reporting

Milestone 12. Every figure on every screen is computed from rows in this database, inside the
permission of the person viewing it. There are no demo numbers, no cached dashboards and no
pre-computed aggregates that could drift from the records.

## The one rule that shapes the module

A metric must be true for the person reading it.

- The **public catalogue** report reads the same visibility rule as the public catalogue
  (`publicVisibilityConditions`): published, verified, not deleted. A draft or unverified record can
  never appear in a public metric, exactly as it cannot appear in the catalogue.
- The **applicant** report is scoped to `actor.userId` inside every query, and only counts personal
  applications (`organisation_id is null`). An organisation application is the organisation's
  record, not the person's.
- The **organisation** report requires membership; the module returns `null` for a non-member, so a
  changed slug in the URL yields a 404 and reveals nothing.
- The **provider** report requires a verified `provider_accounts` claim and counts only programmes
  that account owns.
- The **platform** report requires `platform.analytics.read`. The financial sections additionally
  require `platform.billing.manage`, so a reviewer sees operational counts and no money.

## Range semantics

`src/modules/analytics/range.ts` turns `?preset=&from=&to=&timezone=` into a half-open UTC window.

- "1 March" means 1 March in the viewer's timezone (default `Africa/Lagos`), not on the server.
- A window is `>= start` and `< endExclusive`, so a record at 23:59:59.999 local is counted once.
- Invalid input never silently widens a report. A one-sided range, a reversed range, an impossible
  date (`2026-02-30`) or an unknown preset falls back to the default and the page prints the reason.
- A span longer than `MAX_RANGE_DAYS` (731) is clamped and says so.
- The bucket (`day` / `week` / `month`) is derived from the span so a chart never draws hundreds of
  bars.

## Privacy

`src/modules/analytics/privacy.ts` suppresses aggregate breakdowns of other people's data below
`MIN_AGGREGATE_COHORT` (5). Small categories are removed and reported as a single suppressed figure,
so the report stays truthful without describing one or two people. The threshold applies to
aggregate views only: your own applications, your own organisation's records and your own provider
queue are never suppressed, because you are entitled to see them.

## Money

Amounts are never summed across records. An award amount describes one award; adding awards across
currencies and programmes would invent a figure the records do not support. The platform console
reports verified payment totals per currency, reverses reversed transactions, subtracts refunds, and
shows the net per currency. Unverified transactions are excluded.

## Exports

`src/modules/analytics/exports.ts` builds six reports, each through the same permission check as its
screen:

| Key                         | Who                       |
| --------------------------- | ------------------------- |
| `catalogue`                 | anyone                    |
| `applications`              | signed-in applicant       |
| `organisation-applications` | organisation member       |
| `provider-programmes`       | verified provider account |
| `platform-operations`       | `platform.analytics.read` |
| `data-quality`              | `platform.analytics.read` |

`GET /analytics/export/[report]` streams the CSV. Two serialisation rules matter more than
formatting:

1. A cell beginning with `=`, `+`, `-`, `@`, tab or carriage return is executed as a formula by
   spreadsheet software, so text cells are prefixed with an apostrophe. Numbers stay numbers.
2. A report larger than `MAX_EXPORT_ROWS` (5000) refuses with an error rather than silently
   truncating, because a partial report presented as whole is worse than no report.

Every export writes an `analytics.export` audit event with the report key, the range and the row
count. The file is UTF-8 with a BOM and CRLF line endings so Excel reads it correctly.

## Data quality

`src/modules/analytics/data-quality.ts` runs named rules over **published** records and over the
ingestion review queue. Each finding links to the screen where the record can be fixed. Rules that
the database already enforces as constraints are not repeated here: a blank `official_url` and a
published-but-unverified record are impossible, so they are not findings.

## Surfaces

| Path                              | Permission                |
| --------------------------------- | ------------------------- |
| `/analytics`                      | signed in                 |
| `/analytics/opportunities`        | public                    |
| `/analytics/applications`         | signed in                 |
| `/organisations/[slug]/analytics` | organisation member       |
| `/provider/[slug]/analytics`      | verified provider account |
| `/admin/analytics`                | `platform.analytics.read` |
| `/admin/data-quality`             | `platform.analytics.read` |

## Deliberate limits

- No scheduled report emails, no PDF output, no saved report definitions.
- No cross-milestone historical snapshots: a range filters by record dates, it does not replay past
  states.
- No cohort comparison, forecasting or benchmarking.
- Charts are server-rendered bars and tables; no charting dependency was added.
