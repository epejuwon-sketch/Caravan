# Access review

Status: **procedure drafted; no review has been performed.** No privileged account exists outside
the local fixtures, so the first review will also be the first test of this procedure.

## 1. Principle

Authority is granted by an operator from the command line and recorded in `reviewer_events` and
`audit_events`. There is no HTTP route that assigns reviewer authority, so an access review is an
inspection of database grants and of the people who can run the provisioning script.

## 2. Cadence

| Review                                       | Frequency   | Owner          |
| -------------------------------------------- | ----------- | -------------- |
| Privileged reviewer grants                   | Quarterly   | Platform owner |
| Database credentials                         | Quarterly   | Platform owner |
| Provider accounts (email, payments, hosting) | Quarterly   | Platform owner |
| After any incident or leaver                 | Immediately | Incident owner |

## 3. Procedure

```bash
# 1. List every grant with status, permissions and grant date
REVIEWER_PROVISIONING_ENABLED=true npm run reviewer:provision -- list

# 2. For each holder, answer three questions
#    a. Does the person still need this access?
#    b. Is each elevated permission still justified?
#    c. Has the account a verified second factor?

# 3. Remove what is not needed, with a reason recorded
REVIEWER_PROVISIONING_ENABLED=true npm run reviewer:provision -- \
  revoke --email someone@example.org --operator you@example.org \
  --reason "Left the review team 2026-11-30"

# 4. Record the review outcome in the operations log
```

Elevated permissions — `review_opportunity.publish`, `review_opportunity.withdraw`,
`source.manage`, `commercial.manage`, `platform.operate`, `data.governance`,
`security.oversight`, `audit.read` — are the ones to challenge hardest. Publication is
second-person by database trigger, but a grant still lets someone act; the review is where that
grant is justified.

## 4. Second-factor check

`GET /api/v1/account/mfa` reports `enforcement`, `confirmed` and `verifiedAt` for the signed-in
account. `GET /api/health/ready` reports `checks.mfa`; `READY` requires the key, `required`
enforcement, and no escape hatch. An operator without a confirmed second factor while enforcement
is `required` is a finding, not a preference.

## 5. Database and provider access

The application uses one database role. Splitting the runtime role from the migration role is
recommended but not implemented; until it is, anyone with the connection string can migrate.
Provider accounts (email, payments, hosting, secret manager) are reviewed in their own consoles
because the application cannot enumerate them.

## 6. Known gaps

- No automated report; the review is manual.
- No expiry on grants: access persists until someone revokes it.
- No single sign-on or central identity provider, so "who can run the provisioning script" is a
  question about shell access, not about an identity system.
