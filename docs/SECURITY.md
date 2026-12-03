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

The foundation build has no accounts and no user data. Its security work is about not creating
future problems:

- **No secrets in the repository.** `.env.example` holds empty values only; `.env*` is ignored
  except the example. CI supplies its own throwaway values.
- **Fail closed.** `/api/auth/*` returns `503 NOT_CONFIGURED` rather than serving a session for
  an unconfigured auth stack. There are no providers and no login.
- **No fabricated success.** Health and readiness endpoints report what they actually verified.
  An unreachable database yields `503`, not a green status.
- **Least data in responses.** Readiness reports key names and states; never values, connection
  strings, keys or stack traces.

## Implemented controls

| Control                           | Where                                                         | Notes                                                                                                                                                                                    |
| --------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Security headers                  | `src/proxy.ts`, `src/lib/csp.ts`                              | CSP with per-request nonce, `strict-dynamic`, `object-src 'none'`, `frame-ancestors 'none'`, HSTS in production, `nosniff`, `X-Frame-Options: DENY`, referrer policy, permissions policy |
| Request correlation               | `src/lib/request-id.ts`, `src/proxy.ts`                       | One ID per request, validated and length-capped, echoed in responses and logs                                                                                                            |
| Structured logging with redaction | `src/lib/logger.ts`                                           | Connection strings, bearer tokens, provider keys and secret-looking pairs are masked                                                                                                     |
| Error handling                    | `src/lib/errors.ts`, `src/lib/api-response.ts`                | Unexpected errors return a generic message and never leak internals                                                                                                                      |
| Input validation at the boundary  | `src/modules/config/env.ts`                                   | Required/invalid configuration is detected at startup and reported without values                                                                                                        |
| Database credentials              | `src/modules/database/client.ts`                              | Server-only module; a single pooled client; no query strings in logs                                                                                                                     |
| Migration guard                   | `src/modules/database/migrations.ts`, `scripts/db-migrate.ts` | Production migrations require an explicit flag                                                                                                                                           |
| Destructive-script guards         | `scripts/db-reset.ts`                                         | Confirmation token, non-production check, database-name suffix check                                                                                                                     |
| Payment safety gate               | `src/modules/config/payments.ts`                              | Live provider keys are treated as unsafe unless `BILLING_LIVE_ENABLED=true`; no charge path exists                                                                                       |
| Dependency hygiene                | CI                                                            | `npm audit --omit=dev` and dependency review on pull requests                                                                                                                            |

## Known gaps

These are tracked in `CARAVAN_RISK_REGISTER.md` and close in later milestones.

1. **No authentication or authorisation.** There is no user model, no session, no RBAC and no
   tenant isolation. Nothing is exposed that needs them yet; everything that does is blocked on
   P05.
2. **`style-src 'unsafe-inline'`.** Scripts are nonce-bound, but inline styles are permitted
   because the current UI relies on style attributes. Tightening this is part of P17.
3. **No rate limiting on routes.** A memory-backed limiter exists in `src/lib/rate-limit.ts`
   but is not wired to endpoints; there are no mutating endpoints yet. Wiring is part of P17.
4. **No CSRF protection beyond Auth.js defaults.** No state-changing endpoints exist.
5. **No file upload path.** Document upload (P11) must implement type/size validation, malware
   scanning, private storage and per-tenant access checks before it ships.
6. **No audit log.** Administrative actions do not exist yet; P15 requires an append-only audit
   trail.
7. **No backups or restore drill.** Depends on the managed database decision (P17/P21).
8. **No WAF or DDoS protection.** Depends on hosting (P21).
9. **No secret manager.** Secrets are environment variables. Rotation procedure is documented
   in the governance file but not automated.
10. **No security headers on static assets.** The proxy matcher excludes `_next/static`; those
    responses carry no application code.

## Handling of personal data

No personal data is collected or stored in this build. Before any is collected:

- A lawful basis and consent record must exist.
- Data minimisation and retention periods must be defined and enforced.
- Documents must be stored privately, encrypted at rest, scanned for malware and reachable only
  through authorised, tenant-scoped access.
- Deletion and export requests must be implementable, not aspirational.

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
