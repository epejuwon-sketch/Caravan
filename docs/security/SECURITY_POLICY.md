# Security policy

Owner: engineering, with the platform owner accountable for legal and privacy decisions.
Applies to every branch, every environment and every prompt in the programme.

This is the governing policy. [`docs/SECURITY.md`](../SECURITY.md) remains the current-state
report; where the two differ, this policy wins and the report is corrected.

## 1. Principles

1. **Fail closed.** An unconfigured subsystem refuses the operation and reports `NOT_CONFIGURED`.
   It never pretends to work.
2. **Deny by default.** A route is private unless it is deliberately public; a table is unreadable
   unless a repository exposes it; a permission is withheld unless it is granted.
3. **Authorise on the server, every time.** No client-supplied identity, role or organisation is
   trusted.
4. **Least privilege.** Separate permissions for separate actions; separate database roles for
   application, migration and tests.
5. **No secrets in the client, in logs or in Git.** Only `.env.example` with placeholders is
   committed.
6. **Personal and business documents are private by default**, reachable only through an
   authorisation check and a short-lived signed URL.

## 2. Authentication

| Control                  | Implementation                                            | State                     |
| ------------------------ | --------------------------------------------------------- | ------------------------- |
| Password hashing         | Argon2id via `@node-rs/argon2`                            | IMPLEMENTED, TESTED       |
| Password policy          | Length and composition rules in a shared Zod schema       | IMPLEMENTED, TESTED       |
| Session storage          | `auth_sessions`; cookie holds a session id, not a user id | IMPLEMENTED, TESTED       |
| Revocation               | Checked on every request (`revoked_at`)                   | IMPLEMENTED, TESTED       |
| Absolute and idle expiry | Checked on every request                                  | IMPLEMENTED, TESTED       |
| Account lockout          | Consecutive-failure lockout                               | IMPLEMENTED, TESTED       |
| Email verification       | Token flow; registration refused without a transport      | IMPLEMENTED, TESTED       |
| Password reset           | Single-use token, no account enumeration                  | IMPLEMENTED, TESTED       |
| MFA, passkeys, SSO       | —                                                         | NOT_IMPLEMENTED (P15/P17) |
| Breached-password check  | —                                                         | NOT_IMPLEMENTED (P17)     |

Cookie flags: `HttpOnly`, `Secure` in production, `SameSite=Lax`, scoped path. Session tokens are
opaque random ids; only a hash is stored.

## 3. Authorisation

- Every private repository function takes an `AccessContext`: an `Actor` derived from a validated
  session, or a `SystemContext` with one of six purposes.
- Each repository narrows which purposes it accepts, so `discovery` cannot accept evidence or
  publish, and `background_job` cannot read credentials.
- Resource ownership is checked in the repository, not in the page.
- Organisation roles are enforced by a matrix: a member cannot grant at or above their own level;
  the last owner cannot be removed.
- Reviewer authority is a grant with per-action permissions; provisioning is CLI-only and audited.
- The database independently refuses a published record without `published_at` and a verified
  record without a human actor.

**Multi-tenant isolation.** Application-layer checks are the primary control. Row-level security is
not used (recorded decision, `docs/architecture/TECHNOLOGY_DECISIONS.md` §4.4). Every new
tenant-scoped table must ship with a cross-account isolation test in the `db` suite.

## 4. Input validation and output encoding

- Zod schemas validate every request body, query parameter and form action; the same schema is used
  on the client for immediate feedback and on the server for enforcement.
- SQL is parameterised through Drizzle. No string concatenation of user input into SQL. Raw
  `execute` calls use bound parameters.
- React escapes output by default. `dangerouslySetInnerHTML` is not used.
- URLs accepted from users are scheme-checked; outbound fetches are restricted to HTTPS and an
  allow-list.
- File uploads do not exist yet. When they do, §7 applies before any byte is stored.

## 5. Transport and browser controls

Implemented in `src/proxy.ts` and `src/lib/csp.ts`:

- Per-request nonce CSP (`script-src 'nonce-…' 'strict-dynamic'`), `object-src 'none'`,
  `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`.
- `Strict-Transport-Security` with `preload` in production.
- `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
  `Referrer-Policy: strict-origin-when-cross-origin`, restrictive `Permissions-Policy`,
  `Cross-Origin-Opener-Policy` and `Cross-Origin-Resource-Policy: same-origin`.
- `poweredByHeader` disabled.
- Request id on every request, echoed in logs and error responses.

**CORS.** No cross-origin API is exposed. Same-origin only; no wildcard. If an integration later
needs CORS, it must be an explicit allow-list per route, never `*` with credentials.

**CSRF.** Session cookies are `SameSite=Lax`; server actions reject cross-origin submissions;
state-changing API routes require a JSON content type and same-origin fetch. There is no
token-per-form scheme, which is acceptable for same-site cookie auth but must be revisited if
cross-site embedding is ever introduced.

## 6. Rate limiting

A fixed-window, process-local limiter exists and is wired to the contact route. It is **not**
sufficient for production: limits reset per instance and are not shared. Authentication routes are
protected by lockout rather than the limiter. A shared store (Redis or a platform limiter) is
required before launch (P17).

## 7. Documents and file uploads

No upload endpoint exists. These rules are binding on the stage that adds one (P11):

1. Validate size, declared MIME type and magic bytes; reject anything not on an allow-list.
2. Re-encode images; never serve an uploaded file with an executable content type.
3. Scan for malware before the file is made available; quarantine on failure.
4. Store in a private bucket. Never a public object, never a guessable path.
5. Authorise the requester server-side on every access, then issue a short-lived signed URL.
6. Bind the signed URL to one object and one purpose; log issuance.
7. Keep metadata (owner, category, checksum, size, retention class) in PostgreSQL.
8. Never render user documents inline in a way that can execute script; serve with
   `Content-Disposition: attachment` where appropriate.
9. Retention: delete or anonymise per the retention class, and record the deletion.

**Sensitive document access must be authorised server-side.** A client-side check is never
sufficient, and an object URL must never be stored in a page, a log or an email.

## 8. Secrets

- Secrets live in environment variables, never in source. `.env.example` holds placeholders only.
- `.env*` files are gitignored; `.env.example` is the single committed template.
- `getEnvReport()` reports key names and states, never values.
- Logs redact keys matching secret-shaped patterns; `assertSafeMetadata` guards audit metadata.
- Rotation: a leaked secret is rotated before anything else, then the incident is recorded.
- No secret may be pasted into a chat, a ticket, a commit message or a test fixture.
- CI uses throwaway values, labelled as such in the workflow.

## 9. Encryption

- **In transit:** HTTPS only in production; HSTS preload; database connections must use TLS in
  production (enforced by the provider; the connection string carries `sslmode=require`).
- **At rest:** delegated to the managed database and object store. Application-level field
  encryption is not implemented; if it becomes necessary for a specific field, it must be documented
  and key-managed explicitly.

## 10. Audit logging

- `audit_events` is append-only, records actor type and id, entity, event type, request id and
  redacted metadata.
- Review decisions, evidence decisions, status history and reviewer events have their own
  append-only tables with database triggers.
- Authentication events (sign-in, failure, lockout, reset) are recorded.
- Logs never contain passwords, tokens, full document contents or payment credentials.

Gap: audit writes outside the review module happen after the domain transaction commits (R-100).

## 11. Dependency and supply-chain security

- `package-lock.json` committed; `npm ci` in CI.
- `security.yml`: dependency review on pull requests, `npm audit` on a schedule, CodeQL analysis.
- Dependabot configuration present.
- No postinstall scripts from untrusted packages; new dependencies require a stated reason.

## 12. Privacy and data protection

**Frameworks that apply, subject to legal review:** the Nigeria Data Protection Act 2023 (NDPA) and
NDPC guidance; the UK GDPR and Data Protection Act 2018 for UK users; and the GDPR where EU
residents are served. This document records engineering requirements, not a legal opinion, and
**the platform must not claim compliance until counsel has reviewed it.**

Engineering requirements derived from those frameworks:

| Requirement             | Engineering control                                                               | State                  |
| ----------------------- | --------------------------------------------------------------------------------- | ---------------------- |
| Lawful basis and notice | Privacy notice page; consent recorded where consent is the basis                  | PARTIAL (draft notice) |
| Data minimisation       | Collect only what a flow needs; applicant profile fields are optional             | IMPLEMENTED            |
| Purpose limitation      | Separate tables per purpose; no secondary reuse of application documents          | DESIGNED               |
| Access and correction   | Account profile update; no full export yet                                        | PARTIAL                |
| Erasure                 | Not implemented; must not delete audit history that proves a listing's provenance | NOT_IMPLEMENTED        |
| Retention schedule      | Documented per data class                                                         | NOT_IMPLEMENTED        |
| Breach response         | See §14                                                                           | PARTIAL                |
| Processor agreements    | Required before connecting email, storage, payments or hosting                    | NOT_IMPLEMENTED        |
| Cross-border transfer   | Depends on hosting region; an owner decision                                      | BLOCKED                |

Nigerian specifics to confirm with counsel: NDPC registration/notification obligations, data
protection officer requirement, and any sector rules for health or education data.

## 13. Backup and recovery

No production database exists. The requirement for the deployment stage:

- Managed PostgreSQL with point-in-time recovery and a tested restore.
- Daily logical backup retained off-provider.
- Object storage versioning for documents.
- A documented restore drill with a measured recovery time, run before launch and then quarterly.
- Backups encrypted, access restricted, and never restored into a shared environment.

## 14. Incident response

1. **Contain** — revoke sessions and credentials, disable the affected path.
2. **Assess** — what data, whose, how many, still exposed?
3. **Notify** — the owner; regulators and data subjects within the statutory window where required
   (NDPA and UK GDPR both impose time limits; counsel confirms).
4. **Remediate** — fix, add a regression test, rotate secrets.
5. **Record** — a post-incident note in the repository, without personal data.

A security contact is declared in `SECURITY.md`. There is no on-call rotation yet.

## 15. Secure development

- Every prompt audits before changing, runs the relevant suites, and reports evidence.
- A change that touches authentication, authorisation, payments, uploads or personal data requires a
  database or API test that proves the refusal path, not only the success path.
- Security-relevant decisions are recorded as risks in `CARAVAN_RISK_REGISTER.md`.
- No feature may be described as secure because it has a unit test.

## 16. Current gaps (do not claim otherwise)

| Gap                                         | Severity                  | Stage |
| ------------------------------------------- | ------------------------- | ----- |
| No shared rate limiter                      | High                      | P17   |
| No MFA for privileged accounts              | High                      | P17   |
| No malware scanning (no uploads yet)        | High (when uploads exist) | P11   |
| No data export or erasure                   | High (legal)              | P17   |
| No retention schedule enforcement           | High (legal)              | P17   |
| No production backup or restore drill       | High                      | P21   |
| Audit writes not always transactional       | Low                       | P17   |
| `/status` exposes readiness detail publicly | Low                       | P17   |
