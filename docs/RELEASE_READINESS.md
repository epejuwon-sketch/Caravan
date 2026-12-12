# CARAVAN — Release Readiness Audit

Final milestone (15 of 15). This document records what was verified, how, what was found and
fixed, what remains limited by external dependencies, and the release decision. Every number
below comes from a command run against this working tree; nothing is projected or estimated.

## 1. Scope and method

The audit covered the whole platform built in milestones 1–14: public discovery, identity and
sessions, organisations, opportunity lifecycle, ingestion and provenance, eligibility matching,
AURIELA, the application workspace, reviews, the provider/institutional/partner portals, billing,
analytics, the A.E. integration boundary, and the operational surfaces added in milestone 14.

Method:

1. Record the baseline commit and confirm the working tree was clean before touching anything.
2. Run every gate the repository defines: format, lint, typecheck, unit and integration tests,
   production build, and both browser suites.
3. Rebuild the schema from zero on an empty database and inspect it directly rather than trusting
   the migration files.
4. Probe the running production build over HTTP for authentication, authorisation and header
   behaviour, instead of reading code and assuming it behaves as written.
5. Walk the deployed preview as an anonymous visitor and as a real registered account.
6. Compare what the product _says_ about itself against what it does. In a platform whose promise
   is "no invented data", a false claim in the interface is a release blocker, not a wording issue.

## 2. Baseline

| Item                  | Value                                                            |
| --------------------- | ---------------------------------------------------------------- |
| Branch                | `main`                                                           |
| Starting commit       | `4dc90cd` (milestone 14: hardening, upkeep job, phone-width e2e) |
| Working tree at start | clean                                                            |
| Node / npm            | v24.22.3 / 12.2.2                                                |

## 3. Verification matrix

| Gate                             | Command                                       | Result                                                                                       |
| -------------------------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Formatting                       | `npm run format:check`                        | pass                                                                                         |
| Linting                          | `npm run lint`                                | pass                                                                                         |
| Type checking                    | `npm run typecheck`                           | pass                                                                                         |
| Unit + integration               | `npm test`                                    | 65 files, 873 tests pass                                                                     |
| Production build                 | `npm run build`                               | compiles, 0 errors                                                                           |
| Migrations from empty database   | `npm run db:migrate` on a new database        | applies in one transaction; re-running is a no-op                                            |
| Reference data                   | `npm run db:seed`                             | idempotent                                                                                   |
| Schema verification              | `npm run db:verify`                           | 59 public tables, all expected tables present                                                |
| Migration journal                | `npm run db:check`                            | "Everything's fine"                                                                          |
| Browser suite (real database)    | `E2E_DATABASE_URL=… npm run test:e2e`         | 71 passed, 2 skipped (the two specs that require _no_ database)                              |
| Browser suite (AURIELA provider) | `E2E_DATABASE_URL=… npm run test:e2e:auriela` | 4 passed (grounded answer with citation, eligibility explanation, deletion, honest no-match) |
| Dependency audit (production)    | `npm audit --omit=dev`                        | 0 vulnerabilities                                                                            |
| Dependency audit (all)           | `npm audit`                                   | 4 moderate, dev-only (`drizzle-kit` → `esbuild`); see §8                                     |
| Secret scan                      | tracked-file scan for key patterns            | no secrets; only `sk_test_*` literals inside tests                                           |

## 4. Schema integrity

Measured directly against a freshly migrated database:

| Check                            | Result                              |
| -------------------------------- | ----------------------------------- |
| Tables (public)                  | 59                                  |
| Foreign keys                     | 148, all validated (`convalidated`) |
| Composite foreign keys           | 0                                   |
| Orphaned rows across all 148 FKs | 0                                   |
| Check constraints                | 112                                 |
| Indexes                          | 194, of which 101 unique            |
| Tables without a primary key     | 0                                   |

Uniqueness is enforced with unique indexes rather than `UNIQUE` constraints; both are enforced by
PostgreSQL, and the index form is what Drizzle emits for `uniqueIndex`.

## 5. Security verification

### Headers on the production build

```
content-security-policy: default-src 'self'; script-src 'self' 'nonce-…' 'strict-dynamic';
  style-src 'self' 'unsafe-inline'; … frame-ancestors 'none'; object-src 'none';
  base-uri 'self'; form-action 'self'; upgrade-insecure-requests
x-content-type-options: nosniff
x-frame-options: DENY
referrer-policy: strict-origin-when-cross-origin
permissions-policy: camera=(), microphone=(), geolocation=()
set-cookie: __caravan_csrf=…; Secure; SameSite=lax
```

No `x-powered-by`. The nonce is per request and stamped on every script and stylesheet tag
(`tests/e2e/security.spec.ts`). `style-src 'unsafe-inline'` is the documented, deliberate
trade-off for framework-emitted style attributes; scripts never allow it.

### Probes against the running preview (anonymous)

| Request                                                                 | Response                                                                                                       |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `GET /admin`, `/admin/users`, `/admin/billing`                          | 307 to sign-in (never rendered)                                                                                |
| `GET /provider`, `/billing`, `/workspace`, `/matches`, `/notifications` | 307 to sign-in                                                                                                 |
| `GET /analytics`                                                        | 200 — a designed public page: aggregate catalogue counts only, and it says personal analytics are never public |
| `GET /api/v1/opportunities`                                             | 401 `unauthorized` with a request id                                                                           |
| `GET /api/v1/opportunities` with a forged bearer token                  | 401                                                                                                            |
| `POST /api/webhooks/payments/paystack` with no signature                | 503 `not_configured` (nothing is accepted while no provider is configured)                                     |
| `POST /api/webhooks/payments/paystack` with a bogus signature           | 503 `not_configured`                                                                                           |
| `GET /api/health`                                                       | 200 `{"status":"ok","checks":{"database":"ok"}}`, `no-store`                                                   |

Cross-tenant isolation is asserted in the browser suite rather than by probing the preview, because
a probe needs a second tenant with real records: `workspace.spec.ts` proves one applicant never sees
another's workspace, `billing.spec.ts` proves one person cannot open another's invoice and that
organisation billing stays closed to ordinary members, and `provider-portal.spec.ts` proves partner
access can be shared and revoked.

## 6. Functional verification

| Area                     | Evidence                                                                                                                                                                                           |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public discovery         | Catalogue, filters, sorts and detail pages exercised by `public.spec.ts`; empty catalogue states honestly that nothing is published and disables filters that cannot match                         |
| Registration and sign-in | Live preview: registered a real account, session created immediately, account page reports "Email not confirmed" and "No email provider is configured in this environment, so no message was sent" |
| Authenticated workspace  | Live preview: `/workspace` shows the honest empty state and states that CARAVAN never submits applications                                                                                         |
| AURIELA                  | Live preview: "AURIELA unavailable — no AI provider configured … Nothing is simulated"; with a stub provider, the browser suite proves cited answers and honest no-match                           |
| Billing                  | Live preview: "Payments are not enabled in this environment … nothing will be charged"; free plan entitlements resolved from the subscription, not from the pricing page                           |
| Notifications            | Live preview: honest empty state naming the missing delivery provider                                                                                                                              |
| Error and 404 handling   | `error.tsx` logs only the digest and shows a reference; unknown opportunity slug returns a real 404 page                                                                                           |
| Responsive layout        | 390×844 on `/`, `/opportunities`, `/register`, `/sign-in`, `/analytics`: horizontal overflow 0 px on all five; screenshots reviewed                                                                |
| Operational health       | `/api/health` returns `ok` with database `ok` on the preview and would return 503 if a configured database stopped answering                                                                       |

## 7. Defects found and fixed in this milestone

Only genuine defects were touched; no feature was added and no module was restructured.

1. **Payment return URL used a second, undocumented environment variable.**
   `billing-actions.ts` built the Paystack callback from `process.env.APP_URL` while every other
   link used `NEXT_PUBLIC_APP_URL`. An operator who set the documented variable would still have
   sent a payer back to `http://localhost:3000` after checkout. Replaced by one helper,
   `src/lib/app-url.ts`, used by the identity, organisation and billing paths, plus a static test
   that fails if a second variable name reappears.
2. **Raw plan keys shown to users on `/billing`.** The usage-ceiling list rendered
   `entitlementLabel(key)`, which does not know camelCase limit keys, so a user read
   "savedOpportunities 10". Now uses `limitLabel` / `formatLimit`, the same helpers `/billing/plans`
   already used. Covered by an assertion in `billing.spec.ts`. The same page also printed the plan
   name and a "Free" badge side by side, so the badge is now shown only when it carries a status.
3. **Same defect on the organisation analytics page**, where `key.replace(/_/g, ' ')` left
   `savedOpportunities` untouched. Now uses `limitLabel`.
4. **No operational health endpoint.** The only health route was the authenticated integration
   endpoint, so a load balancer or uptime monitor had nothing honest to poll. Added `/api/health`:
   unauthenticated, `no-store`, reports process and database state only, 503 when a configured
   database does not answer, and no host, build or credential detail. Covered by `security.spec.ts`.
5. **`TRUSTED_PROXY_HOPS` was read by the code but undocumented.** A deployment that could not find
   the setting would silently trust the wrong number of proxy hops. Documented in `.env.example`
   with the failure mode in both directions.

## 8. Known limitations and external dependencies

These are not defects to hide; they are the boundary of what this build claims.

| Limitation                                     | Effect                                                                                        | Needed to close it                                                   |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| No email provider                              | Verification, reset and invitation links are created but never delivered; the UI says so      | Configure `EMAIL_PROVIDER` and a sender                              |
| No payment provider, live mode refused in code | Checkout cannot complete; `LIVE_MODE_SUPPORTED = false`                                       | Live activation signed off deliberately, plus Paystack credentials   |
| No AURIELA provider                            | The assistant stays off and says so                                                           | `AURIELA_PROVIDER` and key                                           |
| No malware scanner on uploads                  | Files are validated by content signature and served privately, but not scanned                | Add a scanner behind the storage interface                           |
| Local disk storage                             | Single-instance only                                                                          | Object store behind `src/server/storage/files.ts`                    |
| No hosted CI                                   | The gate is `npm run verify` plus the browser suites, run locally                             | Add a workflow that runs the same commands with a PostgreSQL service |
| 4 moderate advisories, dev-only                | `esbuild ≤ 0.24.2` reached through `drizzle-kit`; affects a local dev server, not the runtime | Wait for a `drizzle-kit` release; downgrading would break migrations |
| No A.E. connection                             | Deliberate; see `AE_INTEGRATION_CONTRACT.md`                                                  | Milestone 13 work on A.E.'s side                                     |

## 9. Live preview

A production build was served against an isolated database (`caravan_preview`, migrated and seeded
from empty) at `https://work-1-jxcamtheobhoywey.prod-runtime.all-hands.dev`.

Configuration used: `NEXT_PUBLIC_APP_URL` set to the preview origin, a random `IP_HASH_SALT`, and
no email, payment or AI provider — so the preview demonstrates the honest unconfigured states that
a real deployment starts from. One account (`release.audit@example.com`) was registered through the
public form to verify the signed-in surfaces. It holds no elevated role. The database is disposable
and is not a production data store.

## 10. Release decision

**Go for the platform as documented, with the limitations in §8 stated publicly.** Every gate
passes, the schema is sound on a fresh database, the security boundary holds under anonymous
probing, and the interface reports real state everywhere it was checked. The platform is ready to
receive verified opportunity records; it is not yet ready to take payments, send email or answer
through AURIELA until those providers are configured.

Before public launch with real users, the following must be true:

1. `DATABASE_URL` points at a managed PostgreSQL instance with TLS (`DATABASE_SSL=require`) and
   backups.
2. `IP_HASH_SALT` and `NEXT_PUBLIC_APP_URL` are set to production values.
3. `TRUSTED_PROXY_HOPS` matches the real proxy chain.
4. An email provider is configured, so verification and reset links actually arrive.
5. A monitoring probe polls `/api/health` and alerts on 503.
6. `npm run maintenance:run` is scheduled (expiry, stale verification, session and token purge).

## 10a. OLAJI programme status

The OLAJI security and fraud prevention programme (eight prompts) is complete: the risk-event
foundation, the investigation workflow, operational alerting and escalation, behavioural baselines
and rule governance, outbound notification channels with on-call escalation, cross-case intelligence
with investigation SLAs, controlled response and recovery, and the organisation-facing security
console with tenant isolation. Each milestone's boundaries and verification are recorded in
[OLAJI.md](OLAJI.md); the permanent rules are in [AGENTS.md](../AGENTS.md).

Nothing in OLAJI changes the release decision in section 10: no live payments, no email provider, no
AURIELA provider, no object storage, no malware scanner and no A.E. deployment. The organisation
console delivers in-app notifications only and says so on the page.

## 11. Next programme

OLAJI — an eight-prompt security and fraud prevention programme — starts from this tree. It should
extend, not rebuild: the audit event stream, the rate-limit buckets, the abuse/fraud reporting
surface, the ingestion provenance chain and the integration audit trail are already in place and are
the right hooks for it. Nothing in this milestone should be re-implemented to make room for it.
