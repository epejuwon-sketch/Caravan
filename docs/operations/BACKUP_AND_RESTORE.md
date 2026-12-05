# Backup and restore

Status: **procedure implemented, never exercised against a managed provider.** There is no managed
database yet, so no backup exists and no restore has been performed. The verification script is
real and has been run against a local database; the schedule and retention numbers below are
proposals until a provider is chosen.

## 1. What must be backed up

| Asset                   | Why                                                      | Method                                                 |
| ----------------------- | -------------------------------------------------------- | ------------------------------------------------------ |
| PostgreSQL database     | Users, organisations, opportunities, applications, audit | Provider continuous backup with point-in-time recovery |
| Object storage          | Uploaded applicant documents, once uploads exist         | Provider versioning plus cross-region replication      |
| Secret store            | `AUTH_SECRET`, `MFA_ENCRYPTION_KEY`, provider keys       | Secret manager export held offline by the owner        |
| Environment definitions | The exact configuration a release ran with               | Release log, values redacted                           |

A database backup without the matching `MFA_ENCRYPTION_KEY` cannot restore second-factor access;
the key is part of the backup set.

## 2. Target objectives

| Objective                | Target    | Rationale                                                  |
| ------------------------ | --------- | ---------------------------------------------------------- |
| Recovery point objective | 5 minutes | Continuous archiving; the provider must support PITR       |
| Recovery time objective  | 2 hours   | Restore, verify, repoint                                   |
| Retention                | 30 days   | Matches the audit retention window for operational records |
| Restore drill frequency  | Monthly   | A backup that has never been restored is a hypothesis      |

These are proposals. They become commitments only when the provider's capability is confirmed and
the first drill passes.

## 3. Restore procedure

```bash
# 1. Provision an empty database; never restore over the live one
export RESTORE_DATABASE_URL='postgresql://…/caravan_restore?sslmode=require'

# 2. Restore the snapshot with the provider's tool
#    (pg_restore / provider console — provider-specific, recorded per drill)

# 3. Verify the restore without writing to it
npm run db:verify-restore
```

`db:verify-restore` refuses to run when `RESTORE_DATABASE_URL` is missing or equals
`DATABASE_URL`. It reports, as JSON:

| Check                       | Meaning                                                |
| --------------------------- | ------------------------------------------------------ |
| `migrations`                | Applied migration count matches this build             |
| `users`                     | At least one account is present                        |
| Domain table counts         | Row counts per table, for comparison with the source   |
| `documents_owner_integrity` | No document points at a missing user or organisation   |
| `membership_integrity`      | No membership points at a missing organisation or user |
| `application_integrity`     | No application points at a missing opportunity         |
| `audit_trail`               | At least one audit event exists                        |

Exit code is non-zero when any check fails. A restore of an empty database fails by design: an
empty database is not a restore.

## 4. Drill record

Each drill records: date, snapshot identifier, provider, restore duration, the
`db:verify-restore` output, and any discrepancy between source and restored row counts. Store the
record beside the deployment log. A drill that has not been recorded has not happened.

## 5. Known gaps

- No backup exists; the procedure is untested end to end (gate item 18).
- Object storage replication is not configured because no storage exists.
- There is no automated alert when a backup job fails; this depends on the provider.
- Row-count comparison is manual; the script reports counts but does not diff against the source.
