# Security

This document describes the security posture of the CARAVAN foundation build. It is written to
be accurate about what exists, not aspirational. Controls that are planned but absent are listed
as gaps.

## Reporting a vulnerability

Do not open a public issue for a suspected vulnerability. Report it privately to the repository
owner through GitHub's private vulnerability reporting (Security → Report a vulnerability) or
the contact address the owner publishes. Include reproduction steps and affected commit.

There is no bug bounty programme. No personal data, credentials or applicant documents may be
attached to a report.

## What this build protects

The build now holds real accounts: email addresses, password hashes and session records. It does
not yet hold application documents, payment data or opportunity data.

- **No secrets in the repository.** `.env.example` holds empty values only; `.env*` is ignored
  except the example. CI supplies its own throwaway values.
- **Fail closed.** Every account route reads the session on the server and returns `401` without
  one. Without `AUTH_SECRET`, `/api/auth/*` returns `503 NOT_CONFIGURED` instead of a session.
- **Revocable sessions.** A signed token is only accepted while its server-side session row is
  live, so sign-out and password reset end access immediately.
- **No fabricated success.** Health and readiness endpoints report what they actually verified.
  An unreachable database yields `503`, and authentication reports not-ready when no email
  transport exists.
- **Least data in responses.** Readiness reports key names and states; account responses never
  include password hashes, token digests, raw IP addresses or storage keys.

## Implemented controls

| Control                           | Where                                                                  | Notes                                                                                                                                                                                                                                        |
| --------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Security headers                  | `src/proxy.ts`, `src/lib/csp.ts`                                       | CSP with per-request nonce, `strict-dynamic`, `object-src 'none'`, `frame-ancestors 'none'`, HSTS in production, `nosniff`, `X-Frame-Options: DENY`, referrer policy, permissions policy                                                     |
| Request correlation               | `src/lib/request-id.ts`, `src/proxy.ts`                                | One ID per request, validated and length-capped, echoed in responses and logs                                                                                                                                                                |
| Structured logging with redaction | `src/lib/logger.ts`                                                    | Connection strings, bearer tokens, provider keys and secret-looking pairs are masked                                                                                                                                                         |
| Error handling                    | `src/lib/errors.ts`, `src/lib/api-response.ts`                         | Unexpected errors return a generic message and never leak internals                                                                                                                                                                          |
| Input validation at the boundary  | `src/modules/config/env.ts`                                            | Required/invalid configuration is detected at startup and reported without values                                                                                                                                                            |
| Database credentials              | `src/modules/database/client.ts`                                       | Server-only module; a single pooled client; no query strings in logs                                                                                                                                                                         |
| Migration guard                   | `src/modules/database/migrations.ts`, `scripts/db-migrate.ts`          | Production migrations require an explicit flag                                                                                                                                                                                               |
| Destructive-script guards         | `scripts/db-reset.ts`                                                  | Confirmation token, non-production check, database-name suffix check                                                                                                                                                                         |
| Payment safety gate               | `src/modules/config/payments.ts`                                       | Live provider keys are treated as unsafe unless `BILLING_LIVE_ENABLED=true`; no charge path exists                                                                                                                                           |
| Password storage                  | `src/modules/auth/password.ts`                                         | Argon2id via `@node-rs/argon2`; policy enforces 12–128 characters and rejects common and user-derived passwords                                                                                                                              |
| Single-use tokens                 | `src/modules/auth/tokens.ts`                                           | 32 random bytes, base64url; only the SHA-256 digest is stored; expiry and single-use enforced in the service                                                                                                                                 |
| Server-side sessions              | `src/modules/auth/store.ts`                                            | A JWT is usable only while its `auth_sessions` row is live; revocation on sign-out, password reset and idle expiry                                                                                                                           |
| Account lockout                   | `src/modules/auth/service.ts`                                          | 5 failed attempts lock the account for 15 minutes; unknown users take the same verification path                                                                                                                                             |
| Account enumeration resistance    | Auth routes                                                            | Register, resend, forgot-password and failed sign-in return identical responses                                                                                                                                                              |
| Role-based authorisation          | `src/modules/authz/`                                                   | Permission matrix; a member cannot grant a role at or above their own; the last owner cannot be removed; foreign ids return 404                                                                                                              |
| Repository-level access control   | `src/modules/auth/access.ts`, `src/modules/database/repositories/`     | Every private read and write takes an `AccessContext`; a user actor is scoped to their own rows and their organisations; internal contexts name a purpose. 24 PostgreSQL isolation tests cover both directions (see `docs/AUTHORISATION.md`) |
| Request hardening on auth APIs    | `src/modules/auth/http.ts`                                             | JSON content type required, same-origin assertion, 8 KiB body limit, per-route rate limits                                                                                                                                                   |
| Shared rate limiting              | `src/lib/rate-limit.ts`, `src/modules/security/rate-limit-postgres.ts` | `RATE_LIMIT_BACKEND=postgres` stores SHA-256 bucket digests so counters survive restarts and work across instances; sensitive buckets fail closed when the store is unreachable                                                              |
| Second factor                     | `src/modules/security/totp.ts`, `src/modules/security/mfa.ts`          | TOTP with ±1 step drift, replay refusal, AES-256-GCM secrets at rest, Argon2 recovery codes shown once, per-account attempt limit                                                                                                            |
| Data retention                    | `src/modules/retention/service.ts`, `scripts/retention-run.ts`         | Dry-run by default in code, explicit `--execute`, per-category counts recorded in `retention_runs`                                                                                                                                           |
| Log redaction                     | `src/lib/logger.ts`, `src/lib/redact.ts`                               | Tokens, cookies, passwords, keys and URLs with credentials are redacted before logging                                                                                                                                                       |
| Auth audit trail                  | `src/modules/database/repositories.ts` (audit events)                  | Registration, verification, sign-in failures, resets, role changes and ownership transfers are recorded without secrets                                                                                                                      |
| Dependency hygiene                | CI                                                                     | `npm audit --omit=dev` and dependency review on pull requests                                                                                                                                                                                |

## Operations

Enablement and recovery steps for rate limiting, second factor and retention are in
`docs/operations/SECURITY_OPERATIONS.md`.

## Known gaps

These are tracked in `CARAVAN_RISK_REGISTER.md` and close in later milestones.

1. **No transactional email provider.** Registration and password reset are refused with
   `503 NOT_CONFIGURED` unless `AUTH_EMAIL_TRANSPORT=outbox`, which is development-only. A
   production deployment cannot complete sign-up until a provider is connected.
2. **`style-src 'unsafe-inline'`.** Scripts are nonce-bound, but inline styles are permitted
   because the current UI relies on style attributes. Tightening this is part of P17.
3. **Rate limiting defaults to process-local.** `RATE_LIMIT_BACKEND=postgres` provides a shared
   store, but the default remains `memory`, which is wrong behind a load balancer. The readiness
   report marks `memory` as `NOT_CONFIGURED` so this cannot pass unnoticed.
4. **CSRF protection is bespoke.** Auth APIs require a JSON content type and a same-origin
   `Origin`, and the session cookie is `SameSite=Lax`. Auth.js handles CSRF on its own routes.
   A formal review of this combination is still owed (P17).
5. **No file upload path.** Document upload (P11) must implement type/size validation, malware
   scanning, private storage and per-tenant access checks before it ships.
6. **No admin console or admin roles.** `users.status` is the only lever; P15 owns the admin
   surface, step-up authentication and its audit trail.
7. **No backups or restore drill.** Depends on the managed database decision (P17/P21).
8. **No WAF or DDoS protection.** Depends on hosting (P21).
9. **No scheduler.** Retention and discovery jobs run only when invoked; `checks.scheduler` reports
   `NOT_CONFIGURED`.
10. **Second factor is optional and unenrolled.** `MFA_ENFORCEMENT=required` exists, but no account
    has enrolled because no operator has set `MFA_ENCRYPTION_KEY` outside development.
11. **No secret manager.** Secrets are environment variables. Rotation procedure is documented
    in the governance file but not automated.
12. **No security headers on static assets.** The proxy matcher excludes `_next/static`; those
    responses carry no application code.

## Handling of personal data

The account layer collects and stores:

| Data                                    | Where              | Why                                     |
| --------------------------------------- | ------------------ | --------------------------------------- |
| Email address (raw and normalised)      | `users`            | Sign-in and verification                |
| Display name, locale, country, timezone | `users`            | Account presentation                    |
| Argon2id password hash                  | `auth_credentials` | Authentication                          |
| Session records with hashed IP          | `auth_sessions`    | Revocation and abuse investigation      |
| Verification and reset token digests    | `auth_tokens`      | Email verification and account recovery |
| Audit events (ids, event types)         | `audit_events`     | Security traceability                   |

No password, raw token or raw IP address is stored. Before public launch:

- A lawful basis and a consent record must exist for account data.
- Retention and deletion periods must be defined and enforced; account deletion and export do
  not exist yet.
- Documents must be stored privately, encrypted at rest, scanned for malware and reachable only
  through authorised, tenant-scoped access.

## Secrets management

- Local: `.env.local`, never committed, mode `0600`.
- CI: repository secrets, scoped to the workflow, never echoed.
- Production: the hosting platform's secret store; no secret in an image or in the repository.
- Rotation: rotate `AUTH_SECRET`, database credentials and provider keys immediately if exposed,
  and on a schedule recorded in the operations runbook (P21).

## Review expectations

Security-relevant changes (auth, permissions, uploads, payments, data access) require a second
reviewer and a ledger entry describing what was tested. A green test suite is necessary but not
sufficient: the reviewer must check the failure modes, not only the happy path.
