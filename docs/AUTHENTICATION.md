# Authentication, identity and authorisation

This document describes what the identity layer actually does in this repository. It records the
implemented behaviour and the parts that remain open. Nothing here should be read as a claim of
production readiness: no deployment exists, no transactional email provider is connected, and no
external security review has taken place.

## 1. Scope

Implemented in this stage:

- email and password registration with email verification;
- password reset with single-use tokens;
- server-side sessions that can be revoked individually or in bulk;
- account lockout after repeated failures;
- organisation membership roles with a permission matrix;
- resource-level authorisation for documents and applications;
- an account area (`/account`) and account APIs;
- audit events for authentication and organisation changes.

Not implemented, and deliberately out of scope here:

- social or enterprise single sign-on, passkeys, MFA;
- invitations to organisations by email (memberships exist; invites do not);
- email change, account deletion and data export;
- admin console roles (the platform `users.status` field is the only lever today);
- transactional email delivery to real inboxes (see §7);
- row-level security in PostgreSQL (application-layer checks only).

## 2. Data model

Three tables, added by migration `0002_auth_security`:

| Table              | Purpose                                                                 | Key columns and constraints                                                                                                                        |
| ------------------ | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth_credentials` | One row per user who can sign in with a password                        | `user_id` PK/FK → `users` (`cascade`), `password_hash` (`$argon2id$…`), `failed_attempts`, `locked_until`, `password_changed_at`, timestamps       |
| `auth_sessions`    | Server-side session records; a JWT is only usable while its row is live | `id` PK (this is the session id in the token), `user_id` FK, `expires_at`, `last_seen_at`, `revoked_at`, `revoked_reason`, `ip_hash`, `user_agent` |
| `auth_tokens`      | Single-use email verification and password reset tokens                 | `token_hash` unique (SHA-256 of the token), `purpose` enum, `user_id` FK, `expires_at`, `consumed_at`                                              |

Design notes:

- `users` still holds identity only. Credentials live in their own table so that a future
  passwordless or SSO login does not have to alter `users`.
- Raw tokens are never stored. A token is generated with 32 random bytes, base64url-encoded
  (43 characters), and only its SHA-256 digest is written. A database leak therefore does not
  yield usable verification or reset links.
- Client IP addresses are hashed (SHA-256 with the auth secret) before being stored on a session.
  The raw address is never persisted.
- Password hashes are Argon2id (`@node-rs/argon2`), with the library's default memory cost.

## 3. Flows

### Registration

1. `POST /api/auth/register` validates the payload with Zod (email normalised to lower case).
2. The service refuses to create anything when no email transport is configured. It returns
   `503 NOT_CONFIGURED` rather than accepting an account that can never be verified.
3. In one transaction: a `users` row, an `auth_credentials` row (Argon2id hash) and a pending
   verification token are created.
4. A verification message is delivered through the configured transport.
5. The response is deliberately identical for new and existing addresses: `202` with
   `{ status: "accepted" }`. The `delivery` field distinguishes `sent` from `unavailable` so the
   UI can be honest without revealing whether an account exists.

### Email verification

`POST /api/auth/verify-email` with `{ token }`. The token must match the 43-character shape
before any query runs; then the digest is looked up, checked for expiry and single use, and
consumed. Verification marks `users.email_verified_at` and revokes any other outstanding
verification tokens.

### Sign-in

Auth.js (NextAuth v5) with a Credentials provider and JWT session strategy:

1. The provider calls `authenticateWithPassword`, which:
   - looks up the user by normalised email;
   - verifies against a dummy Argon2id hash when the user does not exist, so response time does
     not reveal whether an address is registered;
   - refuses unverified accounts (`email_not_verified`), non-active accounts
     (`account_unavailable`) and locked accounts (`invalid_credentials`);
   - records a failed attempt and locks the account for 15 minutes after 5 failures.
2. On success the JWT callback creates a row in `auth_sessions` and stores its id in the token.
3. Every request resolves the session by looking up that row. Revoking the row ends the session
   even though the JWT has not expired.

Session limits: 30 days absolute, 7 days idle. Idle sessions are revoked with
`revoked_reason = 'idle_timeout'` the next time they are presented.

### Sign-out

Auth.js emits a `signOut` event; the session row is revoked with `revoked_reason = 'logout'`. The
cookie is cleared by Auth.js. A stolen JWT therefore stops working as soon as the legitimate
user signs out.

### Password reset

`POST /api/auth/forgot-password` always answers `202` with the same body. When an account exists,
a single-use token (1 hour) is issued and delivered. `POST /api/auth/reset-password` consumes the
token, writes the new Argon2id hash and revokes every session with
`revoked_reason = 'password_reset'`.

### Account

- `GET /api/account` — the signed-in user's own profile, counts and organisation memberships.
- `PATCH /api/account` — display name, preferred locale, country code and time zone only.
- `GET /api/account/documents` — metadata for the caller's own documents, never storage keys.
- `GET /api/account/applications` — summaries of the caller's own applications.
- `GET /api/account/documents/:id` — one document, subject to ownership or organisation access.

## 4. Authorisation

`src/modules/authz/permissions.ts` defines the role matrix:

| Permission                        | owner | administrator | member | viewer |
| --------------------------------- | :---: | :-----------: | :----: | :----: |
| `organisation:view`               |  yes  |      yes      |  yes   |  yes   |
| `organisation:edit`               |  yes  |      yes      |   no   |   no   |
| `organisation:manage_members`     |  yes  |      yes      |   no   |   no   |
| `organisation:transfer_ownership` |  yes  |      no       |   no   |   no   |
| `organisation:archive`            |  yes  |      no       |   no   |   no   |
| `application:view`                |  yes  |      yes      |  yes   |   no   |
| `application:modify`              |  yes  |      yes      |   no   |   no   |

Documents use the `application:*` permissions: an organisation document is readable by a
member and changeable only by an owner or administrator.

Rules enforced in code:

- A non-member is told the organisation does not exist (`404`), not that access was denied, so
  organisation ids cannot be probed.
- A member can never grant a role at or above their own. Only an owner can grant `administrator`;
  nobody can grant `owner` through `changeMemberRole` — ownership moves through
  `transferOwnership`, which demotes the previous owner to `administrator` in the same
  transaction.
- The last active owner cannot be removed (`409 CONFLICT`).
- Documents owned by another user and not shared with one of the actor's organisations return
  `404`.

`requireDocumentAccess` and `requireApplicationAccess` are the single entry points for resource
checks. Routes must call them; they must not re-implement the comparison.

Repository functions enforce the same rule themselves. Every private read takes an
`AccessContext` (a session-derived `Actor` or an explicit internal context) and refuses a
foreign record, so protecting a route is not the only line of defence. The full read-path
inventory is in [`docs/AUTHORISATION.md`](AUTHORISATION.md).

## 5. Route protection

- API routes read the session server-side on every request. There is no client-side trust.
- Route factories (`createAccountRoute`, `createAccountDocumentRoute`, …) accept injected
  dependencies so the envelope can be tested without a database.
- `src/app/account/page.tsx` redirects to `/login?next=/account` when no session exists, and the
  login form only accepts same-site `next` values.

## 6. Threats considered

| Threat                               | Control                                                                                                        |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Credential stuffing                  | Per-route rate limits; per-account lockout after 5 failures; constant-time-ish unknown-user path               |
| Account enumeration                  | Identical responses for register, resend, forgot-password and failed sign-in                                   |
| Session theft via stolen JWT         | Server-side session row; revocation on sign-out, reset and idle expiry                                         |
| Token theft via database leak        | Only SHA-256 digests stored; single use; short expiry                                                          |
| Cross-account data access            | Ownership and membership checks on every resource read; 404 instead of 403 for foreign ids                     |
| Privilege escalation in organisation | Role matrix plus "cannot grant at or above your own"; single owner invariant in the database                   |
| CSRF on state-changing APIs          | JSON content type required, same-origin assertion, `SameSite=Lax` cookie, Auth.js CSRF token on its own routes |
| Open redirect after sign-in          | `next` must start with a single `/`                                                                            |
| Password in logs or URLs             | Forms use `method="post"`; bodies are never logged; audit metadata is screened for secret-looking keys         |
| Unbounded request bodies             | 8 KiB limit on auth endpoints                                                                                  |

## 7. Email delivery

`AUTH_EMAIL_TRANSPORT` has two values:

- `none` (default) — registration and reset are refused with `503 NOT_CONFIGURED`;
- `outbox` — messages are written as JSON files to `AUTH_MAIL_OUTBOX_DIR` for local development
  and tests. It is refused when `NODE_ENV=production`.

There is no SMTP or API provider integration yet. Until one exists, a production deployment
cannot complete registration. The `/status` page and `GET /api/health/ready` report this
honestly.

## 8. Configuration

| Variable               | Required          | Notes                                                                 |
| ---------------------- | ----------------- | --------------------------------------------------------------------- |
| `AUTH_SECRET`          | Production        | At least 32 characters. Signs JWTs and salts IP hashes                |
| `AUTH_URL`             | Recommended       | Canonical public URL. When unset, `AUTH_TRUST_HOST=true` is required  |
| `AUTH_TRUST_HOST`      | Local development | Trust the `Host` header. Never enable behind a proxy that forwards it |
| `AUTH_EMAIL_TRANSPORT` | No                | `none` or `outbox`                                                    |
| `AUTH_MAIL_OUTBOX_DIR` | No                | Outbox directory, default `.dev-mail`                                 |
| `TRUST_PROXY_HEADERS`  | No                | Read `X-Forwarded-For` when a trusted proxy sets it                   |

Auth.js fails with `UntrustedHost` when neither `AUTH_URL` nor `AUTH_TRUST_HOST` is set. The
route reports that as a server error and logs it; the readiness report marks authentication as
not ready.

## 9. Testing

| Layer    | Command                 | What it covers                                                                                                                                                     |
| -------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Unit     | `npm run test:unit`     | Password policy, token shape and hashing, permission matrix, Zod schemas, route envelopes (400/401/403/503), no secret echo                                        |
| Database | `npm run test:db`       | Registration, duplicate handling, verification replay, lockout, suspended accounts, reset and revocation, idle expiry, organisation roles, cross-account isolation |
| Browser  | `npm run test:e2e:auth` | Register → verify → sign in → account → sign out; wrong password; unverified account; protected redirect; password reveal; labels                                  |

The browser suite runs against a production build with `NODE_ENV=development` so the outbox
transport is permitted, using the disposable test database and a per-run auth secret. It never
touches a development or production database.

The development server's HMR socket is blocked in this environment, which prevents client
hydration; that is why the auth browser suite serves a production build. This does not affect
deployed builds.

## 10. Known gaps

1. No email provider — registration cannot complete in production.
2. No MFA, passkeys or SSO; admins will need MFA before the admin console ships.
3. Rate limiting is process-local memory. A multi-instance deployment needs a shared store.
4. No breached-password list beyond a small common-password denylist.
5. No session management UI (list and revoke individual devices).
6. No email-change flow; changing an email currently requires database work.
7. No account deletion or data export (P17 owns retention and erasure).
8. No admin roles in the application layer; `users.status` is the only lever.
9. No PostgreSQL row-level security; authorisation is application-layer only.
10. No penetration test, and no external review of the Argon2id parameters.
