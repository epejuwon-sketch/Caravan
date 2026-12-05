# Security operations

Status: **runbook for controls that exist in the repository.** Nothing here is deployed, and no
scheduler runs any of it automatically.

## 1. Rate limiting

| Setting                | Default  | Effect                                                                        |
| ---------------------- | -------- | ----------------------------------------------------------------------------- |
| `RATE_LIMIT_BACKEND`   | `memory` | `postgres` shares counters across instances; `memory` is per process          |
| `RATE_LIMIT_FAIL_MODE` | `closed` | Behaviour when the store is unreachable; sensitive buckets always fail closed |

Bucket keys are SHA-256 digests of `bucket:caller`, so stored counters carry no address.

The caller address is read from `X-Forwarded-For` only when `TRUST_PROXY_HEADERS=true`. With the
flag off, a forwarded header is ignored and every anonymous caller shares one bucket: correct
behind a proxy that overwrites the header, and deliberately conservative when it does not. A header
value that is not a bare IPv4 or IPv6 address is discarded rather than used as a key.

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

Enforcement is `required` by default when `NODE_ENV=production`; an explicit
`MFA_ENFORCEMENT=optional` wins. Set it to `required` in staging too, but only after every operator
has enrolled, otherwise those accounts are refused privileged access. A TOTP code is accepted once:
the matched time step is stored and a second use is refused and audited (`mfa.replay_rejected`).

Irreversible reviewer actions — publish, withdraw, verify, reject, `source.manage`,
`commercial.manage`, `platform.operate`, `data.governance` — additionally require a second factor
verified within `MFA_STEP_UP_MAX_AGE_SECONDS` (default 600). A long-lived session must prove
possession again before acting.

`MFA_ALLOW_UNENROLLED_PRIVILEGED=true` lets a deployment without `MFA_ENCRYPTION_KEY` stay
operable. Readiness reports `mfa: DEGRADED` while it is set; it is a migration aid, not a steady
state.

To clear a lost second factor for one account:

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

## 4. Transactional email

`EMAIL_PROVIDER=resend` with `RESEND_API_KEY` and `EMAIL_FROM` enables real delivery. Every attempt
is recorded in `email_deliveries` with a SHA-256 digest of the recipient, the provider, the status
and a short error code — never the address or the body. `EMAIL_PROVIDER=console` writes to
`MAIL_OUTBOX_DIR` and is refused in production. `smtp` is recognised but has no adapter in this
build, so it is reported as `incomplete` rather than silently accepted.

`GET /api/health/ready` reports `checks.email`; a configured provider that has not delivered
anything yet is `CONFIGURED_NOT_VERIFIED`, which is honest but not evidence of delivery. Send one
message to a real inbox before treating the gate as closed.

## 5. Database transport

`DATABASE_URL` must carry `sslmode=require` (or `verify-ca`/`verify-full`) for a hosted database.
Readiness reports `checks.database.transport` and `checks.database.insecureAcknowledged`. The
launch decision is `NO_GO` when the transport is not `TLS` and the connection was not explicitly
acknowledged. `DATABASE_ALLOW_INSECURE=true` acknowledges a local connection, is development-only,
and never changes the reported transport: a plaintext connection is still reported as `INSECURE`.

## 6. Verification

1. `GET /api/health/ready` — `rateLimit`, `mfa` and `scheduler` appear with an explicit state.
2. `/status` — the same three checks are visible with the same detail.
3. `npm run test:db` — MFA, retention and rate-limit suites run against PostgreSQL.
4. `npm run test:e2e` — signed-out `/account/security` redirects to login; `/api/v1/account/mfa`
   answers `401`.
5. `npm run db:verify-restore` against a restore, per
   [`BACKUP_AND_RESTORE.md`](./BACKUP_AND_RESTORE.md).
