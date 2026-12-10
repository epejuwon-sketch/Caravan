# CARAVAN — Security and Data Handling

Milestone 1 establishes the principles, the permission model and the guardrails that later
milestones must follow. Nothing in this document claims a control that is not implemented; the
status column says what exists today.

## 1. Principles

1. **Server-side authorisation.** Every access decision happens on the server. The browser may hide
   a control, but hiding is never the control.
2. **Least privilege.** Roles grant the smallest capability set they need. Platform roles never
   imply organisation authority.
3. **Organisation isolation.** Organisation records are reachable only through an active membership
   of that exact organisation.
4. **Validate at the boundary.** Untrusted input is parsed into typed values before it reaches the
   database; invalid values are rejected or explicitly reported.
5. **Deny by default.** A missing session, missing membership or unknown permission means no.
6. **No secrets in code or in the browser.** Provider keys and database credentials come from the
   server environment only.

## 2. Permission model

Two independent matrices live in `src/modules/identity/permissions.ts`:

| Platform role | Capabilities                                                                                         |
| ------------- | ---------------------------------------------------------------------------------------------------- |
| `member`      | Public discovery, own profile, own applications, own documents                                       |
| `reviewer`    | Member capabilities + review queue, opportunity update, verification, moderation, source management  |
| `admin`       | Reviewer capabilities + create/publish opportunities, user management, audit read, platform settings |
| `owner`       | Admin capabilities + integrations and billing                                                        |

| Organisation role | Capabilities                                                                                 |
| ----------------- | -------------------------------------------------------------------------------------------- |
| `member`          | Read organisation, own applications and documents                                            |
| `reviewer`        | Member + read all organisation applications                                                  |
| `admin`           | Reviewer + update organisation, manage members, manage applications, read organisation audit |
| `owner`           | Admin + organisation billing                                                                 |

Guards:

- `authorizePlatform(actor, permission)` — platform scope only.
- `authorizeOrganisation(actor, organisationId, permission)` — requires an **active** membership of
  that organisation, then checks the organisation matrix. Invited, suspended and removed
  memberships are rejected.
- `canPlatform` / `canOrganisation` — pure predicates for UI hints; never a substitute for a guard.

Status: implemented and unit tested (14 tests covering escalation, cross-organisation access and
inactive memberships).

## 3. Insecure direct object references (IDOR)

The rule for every future endpoint: **derive scope from the session, then verify the requested
object belongs to that scope.** Never accept an organisation id, user id or document id as
authority.

- Organisation reads/writes must call `authorizeOrganisation` with the organisation id from the
  record being modified, after confirming the actor's membership.
- Repository functions must filter by owner or organisation id in SQL, not in JavaScript after
  loading rows.
- Tests must include the negative case: an administrator of organisation A attempting to read or
  change organisation B.

Status: guard implemented and tested; route handlers that use it arrive in milestone 2.

## 4. Input validation

- Zod schemas define every accepted shape (`opportunityInputSchema`, catalogue search parsing).
- URL search params are parsed field by field; invalid values are dropped and reported to the user
  rather than silently ignored or passed to SQL.
- SQL is always parameterised through Drizzle. The one `sql.raw` usage is in a test helper with
  static table names.
- `LIKE`/`ILIKE` patterns are escaped so `%` and `_` in a search term cannot broaden a query.
- Official links and source URLs must be `http(s)`; the database enforces the same rule.

## 5. Sessions and authentication

Not implemented in milestone 1. `src/modules/identity/session.ts` defines the contract only, with
an explicit note that no implementation may treat an absent session as authorised.

Requirements for milestone 2:

- HttpOnly, `Secure`, `SameSite=Lax` cookies with a rotating session id; no tokens in
  `localStorage`.
- Session expiry and server-side revocation.
- Password hashing with Argon2id if passwords are used, or a reviewed magic-link/SSO flow.
- Re-authentication for sensitive actions (role changes, billing, integration credentials).
- Login, invitation and password-reset rate limits.

## 6. Rate limiting

Architecture only: `RATE_LIMIT_DRIVER` is reserved and no limiter is wired up. Public routes are
read-only and parameterised, and there is no write surface yet. Milestone 2 introduces a limiter
for authentication, invitations and every mutating endpoint, keyed by user and IP.

## 7. Audit logging

`src/modules/audit/audit.ts` provides `recordAuditEvent` and `sanitizeAuditMetadata`.

- Redacts keys matching `password`, `secret`, `token`, `authorization`, `apiKey`, `credential`,
  `cookie` at any depth (up to three levels).
- Truncates strings to 500 characters and arrays to 20 entries.
- Converts dates to ISO strings and drops unknown deep objects.
- Stores a salted hash of the IP address; raw IPs are not stored.

Events to record from milestone 2 onwards: sign-in success/failure, role changes, organisation
membership changes, opportunity create/update/verify/publish/unpublish, document upload/delete,
integration credential issue/revoke, billing changes.

Status: writer and redaction implemented and unit tested; callers arrive with the write surfaces.

## 8. File uploads (milestone 8)

Boundaries defined now:

- Metadata only in `documents`; bytes go to object storage with server-generated keys.
- Maximum 25 MiB enforced in the database and at the upload boundary.
- Allow-list of MIME types and extension checks; content sniffing before storage.
- Virus/malware scan before a document becomes downloadable (`quarantined` status exists).
- Downloads served through an authorised handler or short-lived signed URLs; never a public bucket.
- Original filenames are never used as storage keys.

Status: schema and limits exist; no upload endpoint is enabled.

## 9. Secrets and configuration

- `.env.example` documents required variables; real values live in the deployment environment.
- `.env*` files are git-ignored.
- `AURIELA_API_KEY` and any future provider key are server-side only and must never be referenced
  from a client component or returned in a response.
- Rotating a secret must not require a code change.

## 10. Logging and error handling

- Server logs contain an error name and scope, never connection strings, tokens, document contents
  or personal data.
- Client error boundaries log only the Next.js digest and show a generic message with a reference.
- The database-not-configured condition is reported to users as a configuration issue, not as an
  empty result set, and never includes the connection string.

## 11. Transport and browser hardening

Implemented in `next.config.ts` for every route:

| Header                    | Value                                                                                                                                                       |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `X-Content-Type-Options`  | `nosniff`                                                                                                                                                   |
| `X-Frame-Options`         | `DENY`                                                                                                                                                      |
| `Referrer-Policy`         | `strict-origin-when-cross-origin`                                                                                                                           |
| `Permissions-Policy`      | camera, microphone, geolocation disabled                                                                                                                    |
| `Content-Security-Policy` | `default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, inline scripts allowed for the Next bootstrap |

`poweredByHeader` is disabled. HSTS is expected to be terminated at the platform/edge layer.

Known gap: the CSP allows inline scripts because Next injects its bootstrap without a nonce. A
nonce-based policy is scheduled for the hardening milestone (14).

## 12. Data handling

- Public: published opportunities and reference data (countries, currencies, categories).
- Private: profiles, organisations, memberships, applications, saved opportunities, documents,
  notifications, audit events.
- Sensitive: applicant financial details, document contents, credentials, audit metadata.
- No sensitive data is rendered in the public catalogue, in URLs, or in error messages.
- Analytics (milestone 12) must be aggregate and must not expose private records.

## 13. Consent and sensitive actions

Sensitive actions require explicit user intent and, where relevant, re-authentication: publishing an
opportunity, deleting an organisation, changing roles, connecting an integration, enabling billing,
and any action AURIELA proposes to take on the user's behalf. CARAVAN never submits an application
to a funding provider automatically.

## 14. Abuse and fraud

Planned for milestone 5/9: duplicate detection on ingested opportunities, provider impersonation
checks, source reputation, and a reporting path for users. Milestone 1 establishes the provenance
fields (`source_id`, `source_verifications`) that make these possible.

## 15. Open security decisions

- Identity provider and password policy for milestone 2.
- Object storage provider and malware scanning service for milestone 8.
- Retention and deletion periods for documents and audit events.
- Nonce-based CSP rollout and report-only monitoring window.
- Penetration test scope before launch (milestone 15).
