# Authorisation and private data access (P05-1)

This document is the authoritative inventory of how CARAVAN decides who may read
or change private data. It records the access model, every repository read path,
and the tests that prove cross-account isolation against PostgreSQL.

## 1. Identity is derived, never supplied

| Property         | Implementation                                                                                                                                  | Evidence                                                           |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Provider         | Auth.js (`next-auth` v5 beta) with a Credentials provider that calls `authenticateWithPassword`                                                 | `src/modules/auth/config.ts`, `src/modules/auth/service.ts`        |
| Session storage  | `auth_sessions` table; the JWT carries only a session id                                                                                        | `src/modules/database/schema/auth.ts`, `src/modules/auth/types.ts` |
| Actor resolution | `getActor()` reads the Auth.js session, then `resolveActor()` reloads the row and validates it                                                  | `src/modules/auth/actor.ts`                                        |
| Revocation       | Checked on every request: `revoked_at`, absolute expiry, idle expiry, account status, email verification                                        | `src/modules/auth/actor.ts`                                        |
| Client input     | No route, service or repository accepts a user id from the request as identity. Account routes call `getActor()` and pass the resulting `Actor` | `src/app/api/account/**`                                           |

An `Actor` can only be produced by `resolveActor()` from a validated session row.
It is a plain object, so it is not a cryptographic token, but nothing in the
request path constructs one: `getActor()` is the sole entry point, and it takes
no parameters.

## 2. The access context

Every repository function that touches private data takes an `AccessContext` as
its second parameter (`src/modules/auth/access.ts`):

```ts
type AccessContext = Actor | SystemContext;
type SystemContext = { kind: "system"; purpose: SystemPurpose };
```

- `Actor` — a signed-in user, scoped to their own records and to organisations
  where they hold an active membership.
- `SystemContext` — an internal context built by server code with one of six
  purposes: `authentication`, `account_lifecycle`, `authorisation`,
  `background_job`, `admin_console`, `discovery`. Each repository narrows the
  list it accepts, so `background_job` cannot read credentials, `authentication`
  cannot read audit trails, and `discovery` cannot accept evidence or publish.

Rules enforced in the repositories themselves:

1. A record that exists but is not reachable throws `NOT_FOUND`. The response is
   identical to a missing record, so ids cannot be probed.
2. `requireOwnUserId` rejects a forged user id in a list call.
3. Organisation-scoped reads call `requireOrganisationPermission`, which requires
   an active membership with a role that carries the permission.
4. Writes apply the same ownership rule as reads, so a foreign record cannot be
   modified or deleted either.
5. `requireSystemContext` refuses an `Actor`, so no request can escalate into an
   internal context.

## 3. Read-path inventory

`ctx` = the function requires an `AccessContext`. "Route" means the path is
reachable from an HTTP handler today; "Service" means only from server code.

### Private, user-owned records

| File                    | Function                              | ctx | Ownership rule                                                                    | Reachable                             | Status   |
| ----------------------- | ------------------------------------- | --- | --------------------------------------------------------------------------------- | ------------------------------------- | -------- |
| `documents.ts`          | `requireDocumentAccess`               | yes | Owner, or org member with `application:view`/`application:modify`                 | Route (`/api/account/documents/[id]`) | ENFORCED |
| `documents.ts`          | `listDocumentMetadataForUser`         | yes | `requireOwnUserId`                                                                | Service (`listAccountDocuments`)      | ENFORCED |
| `documents.ts`          | `listDocumentMetadataForOrganisation` | yes | Active membership + `application:view`                                            | Service                               | ENFORCED |
| `documents.ts`          | `createDocumentMetadata`              | yes | Actor may only create for themselves or an org they administer                    | Service                               | ENFORCED |
| `documents.ts`          | `softDeleteDocument`                  | yes | Owner, or org member with `application:modify`                                    | Service                               | ENFORCED |
| `applications.ts`       | `createApplication`                   | yes | Same rule as documents                                                            | Service                               | ENFORCED |
| `applications.ts`       | `transitionApplicationStatus`         | yes | Owner/org member with `application:modify`; recorded actor must match the context | Service                               | ENFORCED |
| `applications.ts`       | `listApplicationsForUser`             | yes | `requireOwnUserId`                                                                | Service (`listAccountApplications`)   | ENFORCED |
| `applications.ts`       | `listApplicationHistory`              | yes | Owner/org member with `application:view`                                          | Service                               | ENFORCED |
| `applicant-profiles.ts` | `upsertApplicantProfile`              | yes | `requireOwnUserId`                                                                | Service                               | ENFORCED |
| `applicant-profiles.ts` | `findApplicantProfileByUserId`        | yes | `requireOwnUserId`                                                                | Service                               | ENFORCED |
| `applicant-profiles.ts` | `replaceProfileCategories`            | yes | Profile must belong to the actor                                                  | Service                               | ENFORCED |
| `applicant-profiles.ts` | `listProfileCategories`               | yes | Profile must belong to the actor                                                  | Service                               | ENFORCED |
| `users.ts`              | `findUserByEmail`                     | yes | System only (`authentication`, `account_lifecycle`, `admin_console`)              | Internal                              | ENFORCED |
| `users.ts`              | `createUser`                          | yes | System only (`account_lifecycle`, `admin_console`)                                | Internal                              | ENFORCED |
| `users.ts`              | `anonymiseUser`                       | yes | Self or system                                                                    | Internal                              | ENFORCED |
| `audit.ts`              | `listAuditEventsForEntity`            | yes | System only (`admin_console`, `background_job`, `authorisation`)                  | Internal                              | ENFORCED |
| `audit.ts`              | `listAuditEventsBefore`               | yes | System only (`admin_console`, `background_job`)                                   | Internal                              | ENFORCED |

### Organisation records

| File               | Function                        | ctx | Ownership rule                                              | Reachable        | Status   |
| ------------------ | ------------------------------- | --- | ----------------------------------------------------------- | ---------------- | -------- |
| `memberships.ts`   | `requireOrganisationPermission` | yes | Membership + permission matrix                              | Internal         | ENFORCED |
| `memberships.ts`   | `addMembership`                 | yes | `organisation:manage_members`                               | Internal (authz) | ENFORCED |
| `memberships.ts`   | `listMemberships`               | yes | `organisation:view`                                         | Internal (authz) | ENFORCED |
| `memberships.ts`   | `findActiveMembership`          | yes | Own row only; `undefined` for another user                  | Internal (authz) | ENFORCED |
| `memberships.ts`   | `findMembershipForManagement`   | yes | `organisation:manage_members` before reading another member | Internal (authz) | ENFORCED |
| `memberships.ts`   | `changeMembershipRole`          | yes | `organisation:manage_members`                               | Internal (authz) | ENFORCED |
| `memberships.ts`   | `revokeMembership`              | yes | `organisation:manage_members`                               | Internal (authz) | ENFORCED |
| `organisations.ts` | `createOrganisation`            | yes | Any actor; creates the caller's owner membership            | Service          | ENFORCED |
| `organisations.ts` | `findOrganisationById`          | yes | `organisation:view`                                         | Internal (authz) | ENFORCED |
| `organisations.ts` | `listOrganisationsForUser`      | yes | `requireOwnUserId`                                          | Service          | ENFORCED |
| `organisations.ts` | `archiveOrganisation`           | yes | `organisation:archive`                                      | Internal (authz) | ENFORCED |

### Opportunity pipeline (private until published)

| File               | Function                                                | ctx | Rule                                                | Reachable | Status   |
| ------------------ | ------------------------------------------------------- | --- | --------------------------------------------------- | --------- | -------- |
| `opportunities.ts` | `findOpportunityById`                                   | yes | Actor sees only `published`; system sees any status | Service   | ENFORCED |
| `opportunities.ts` | `findOpportunityBySlug`                                 | yes | Same                                                | Service   | ENFORCED |
| `opportunities.ts` | `createOpportunity`                                     | yes | System (`admin_console`, `background_job`)          | Internal  | ENFORCED |
| `opportunities.ts` | `transitionOpportunityStatus`                           | yes | System (`admin_console`) only                       | Internal  | ENFORCED |
| `opportunities.ts` | `expireDueOpportunities`                                | yes | System (`background_job`) only                      | Internal  | ENFORCED |
| `evidence.ts`      | `listSources`, `listSourceChecks`, `listEvidenceClaims` | yes | System (`admin_console`/`background_job`) only      | Internal  | ENFORCED |
| `evidence.ts`      | `addSource`, `recordSourceCheck`                        | yes | System (`admin_console`/`background_job`)           | Internal  | ENFORCED |
| `evidence.ts`      | `acceptSource`, `rejectSource`                          | yes | System (`admin_console`) only                       | Internal  | ENFORCED |

Evidence rows carry the reviewer's id and note, so they are internal at every status, including
`published`. The public detail page reads `PublishedOpportunitySource` — url, title, source type and
last-checked date — from `findPublishedOpportunityBySlug`, not from this module. `acceptSource` and
`rejectSource` additionally require the reviewer to be an active account with a verified email
(`requireEligibleReviewer`), checked inside the same transaction. A `background_job` context cannot
accept a source; it may only propose one and record a check.
| `eligibility.ts` | `listCriteria` | yes | Published opportunity, or system | Service | ENFORCED |
| `eligibility.ts` | `replaceCriteria` | yes | System (`admin_console`) | Internal | ENFORCED |

### Public reference data (no context required)

| File               | Function                                                                                    | Why it is public                                      |
| ------------------ | ------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `opportunities.ts` | `listPublishedOpportunities`                                                                | Filters `status = published`; used by the public site |
| `opportunities.ts` | `isTransitionAllowed`                                                                       | Pure function                                         |
| `providers.ts`     | `listProviders`, `findProviderBySlug`, `listActiveFundingCategories`, `findFundingCategory` | Funder reference data shown on public pages           |
| `geography.ts`     | `listCountries`, `listRegions`, `listCities`                                                | Reference data                                        |
| `audit.ts`         | `recordAuditEvent`                                                                          | Append-only write; never returns private rows         |

`providers.createProvider` and `geography.createCity` are reference-data writes
with no actor parameter. They are unreachable from any route and are used only by
tests today; they are listed in §5 as residual work.

## 4. Service and route boundaries

- Account routes (`/api/account`, `/api/account/documents`,
  `/api/account/applications`) resolve the actor through `getActor()` and return
  `401 UNAUTHORIZED` when it is null. They never read an identity from the body.
- `src/modules/accounts/service.ts` takes an `Actor` and filters every query by
  `actor.userId`. It does not accept a user id parameter.
- `src/modules/authz/organisation.ts` performs membership and role checks and
  passes the actor down to the repository calls.
- Background work must construct `systemContext("background_job")` explicitly.
  No scheduled job exists yet; when one is added it must not reuse a user actor.

## 5. Residual gaps

| Gap                                               | Impact                                                                                        | Owner |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------- | ----- |
| `createProvider` and `createCity` take no context | Reference-data writes could be called by any server module                                    | P06   |
| No row-level security in PostgreSQL               | A bug in application code could still read across tenants if it bypassed the repository layer | P17   |
| No admin role                                     | `admin_console` contexts are constructed in code, not granted to a person                     | P15   |
| No session or device list                         | A user cannot review their own sessions                                                       | P17   |
| Rate limiting is process-local                    | See R-39                                                                                      | P17   |

## 6. Tests

`tests/db/isolation.test.ts` runs against PostgreSQL with two independent
accounts. It covers, in both directions: own reads, foreign reads, foreign
writes, foreign deletes, forged user ids, forged record ids, unauthenticated
routes, organisation isolation and unpublished opportunities. Results are
recorded in `CARAVAN_VERIFICATION_LEDGER.md` §K.

## 11. Reviewer grants (P08)

Reviewer authority is not a role on `users` and not a membership role. It is a grant:

- `reviewers` holds one row per person, with `status` `active`, `suspended` or `revoked`;
- `reviewer_permissions` holds the specific permission strings;
- `reviewer_events` records every change, append-only.

`getReviewerAccess(db, actor)` is called on every review request. It returns `undefined` for a
missing or revoked grant, and services call `requireReviewer(db, actor, permission)` before doing
anything. Suspension is checked at request time, so a live session cannot outlive a suspension.

The only way to create or change a grant is `npm run reviewer:provision`, which requires
`REVIEWER_PROVISIONING_ENABLED=true` and an operator account with a verified email. No HTTP route
exists for provisioning, and the review screen renders forms only when the actor holds the matching
permission — but the services and repositories enforce the same checks, so a crafted POST is
refused just the same.

The permission list, the default grant, and the checklist each permission unlocks are in
[`docs/REVIEW_WORKFLOW.md`](REVIEW_WORKFLOW.md).
