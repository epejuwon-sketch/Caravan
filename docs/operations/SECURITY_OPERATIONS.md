# Security operations

Status: **runbook for controls that exist in the repository.** Nothing here is deployed, and no
scheduler runs any of it automatically.

## 1. Rate limiting

| Setting                | Default  | Effect                                                                        |
| ---------------------- | -------- | ----------------------------------------------------------------------------- |
| `RATE_LIMIT_BACKEND`   | `memory` | `postgres` shares counters across instances; `memory` is per process          |
| `RATE_LIMIT_FAIL_MODE` | `closed` | Behaviour when the store is unreachable; sensitive buckets always fail closed |

Bucket keys are SHA-256 digests of `bucket:caller`, so stored counters carry no address.

Switch to the shared store before running more than one instance:

```bash
RATE_LIMIT_BACKEND=postgres npm run db:migrate   # rate_limit_counters must exist
RATE_LIMIT_BACKEND=postgres npm run start
```

`GET /api/health/ready` reports `checks.rateLimit` with the backend, whether counters are shared
and the fail mode. `memory` is reported as `NOT_CONFIGURED`, never as ready for scale.

## 2. Second factor (TOTP)

Enrolment requires `MFA_ENCRYPTION_KEY` — a base64 32-byte key:

```bash
openssl rand -base64 32     # set MFA_ENCRYPTION_KEY to the output
```

Without the key, `POST /api/v1/account/mfa` answers `503 NOT_CONFIGURED` and no secret is stored.
TOTP secrets are stored as AES-256-GCM ciphertext; recovery codes as Argon2 hashes and shown once.

Set `MFA_ENFORCEMENT=required` only after every privileged account has enrolled, otherwise those
accounts are refused privileged access. To clear a lost second factor for one account:

```bash
npm run mfa:reset -- --email operator@example.com --reason "verified out of band"
```

The reset removes the TOTP secret and every recovery code and writes an audit event.

## 3. Retention

```bash
npm run retention:run -- --dry-run     # report only, no deletions
npm run retention:run                 # execute and record a run
```

Each invocation writes one `retention_runs` row with counts per category. There is no scheduler,
so this is a manual or cron-driven step; `checks.scheduler` reports `NOT_CONFIGURED` until one
exists.

## 4. Verification

1. `GET /api/health/ready` — `rateLimit`, `mfa` and `scheduler` appear with an explicit state.
2. `/status` — the same three checks are visible with the same detail.
3. `npm run test:db` — MFA, retention and rate-limit suites run against PostgreSQL.
4. `npm run test:e2e` — signed-out `/account/security` redirects to login; `/api/v1/account/mfa`
   answers `401`.
