# Scheduled jobs

Status: **one endpoint exists and is authenticated; no scheduler calls it.** Discovery runs only
when a person starts it or when something external calls `GET /api/cron/discovery` with the
scheduler credential. Readiness reports `checks.scheduler: NOT_CONFIGURED` until
`DISCOVERY_SCHEDULER_SECRET` is set.

## 1. The job surface

| Job            | Entry point                              | Authentication                                      | Cadence |
| -------------- | ---------------------------------------- | --------------------------------------------------- | ------- |
| Discovery pass | `GET`/`POST /api/cron/discovery?limit=5` | `Authorization: Bearer $DISCOVERY_SCHEDULER_SECRET` | Daily   |
| Review sweep   | `npm run review:sweep`                   | Operator's own database credentials                 | Daily   |
| Retention run  | `npm run retention:run -- --dry-run`     | Operator's own database credentials                 | Monthly |
| Restore drill  | `npm run db:verify-restore`              | `RESTORE_DATABASE_URL`                              | Monthly |

The discovery route is the only path that starts work without a signed-in user. It answers `503`
when the secret is unset and `401` when the secret is wrong, so a missing setting is never
mistaken for an authorised call. It runs the same governed path as a manual reviewer run: approved
sources only, one live run per source, drafts never publications.

## 2. Wiring a scheduler

```bash
# The secret is the only credential; generate it once and store it in the secret manager
openssl rand -hex 32        # → DISCOVERY_SCHEDULER_SECRET

# Confirm the route refuses anonymous callers before scheduling it
curl -i https://staging.example.com/api/cron/discovery          # expect 503 or 401
curl -i -H "Authorization: Bearer $DISCOVERY_SCHEDULER_SECRET" \
     https://staging.example.com/api/cron/discovery?limit=2      # expect 200
```

Any scheduler that can send a bearer token works (platform cron, GitHub Actions schedule, a
managed cron service). Point it at the route once a day and alert on a non-2xx response. The route
is safe to call more often than daily: sources that are not due are skipped, and one live run per
source is enforced by the database, not by the schedule.

## 3. What the pass does and does not do

- It never publishes. Candidates become drafts and enter the review queue.
- It never verifies. A machine-found opportunity stays `DISCOVERED` until a reviewer inspects the
  source.
- It records a run row with per-source results, so a failed source is visible rather than silent.
- It is bounded by `limit` (1–20) to keep one invocation inside the platform's request timeout.

## 4. Monitoring

| Signal              | Where                              | Meaning                                |
| ------------------- | ---------------------------------- | -------------------------------------- |
| `checks.scheduler`  | `GET /api/health/ready`            | `READY` only when the secret is set    |
| Last run per source | `discovery_runs`, reviewer console | A source that has not run is stale     |
| Run errors          | `discovery_run_errors`             | Fetch failures, parse failures, blocks |

No alerting exists. Until it does, the run history is checked manually after each scheduled pass.

## 5. Known gaps

- No scheduler is configured, so no job runs automatically (gate item 20).
- Review sweep, retention and restore drill are manual scripts with no scheduling or alerting.
- The route has no per-caller rate limit beyond the shared limiter; the bearer secret is the only
  control, which is why it must be long and stored as a secret.
