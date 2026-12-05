# Incident response

Status: **runbook drafted, never exercised.** No rota exists, no paging provider is configured and
no incident has been handled. The steps are written so the first responder does not have to invent
them; they are not evidence that the process works.

## 1. Severity

| Level | Definition                                                                       | Response target      |
| ----- | -------------------------------------------------------------------------------- | -------------------- |
| SEV1  | Personal data exposed, accounts taken over, payments charging wrongly, data lost | Immediate, all hands |
| SEV2  | A core journey is unavailable (sign-in, application submission, discovery)       | Same day             |
| SEV3  | A degraded but usable feature, or a single affected account                      | Next working day     |
| SEV4  | Cosmetic or documentation defect                                                 | Backlog              |

Data-protection incidents are SEV1 by default: Nigerian NDPA and UK GDPR both impose notification
deadlines that start when the controller becomes aware, not when the fix lands.

## 2. First fifteen minutes

1. **Record** the time, the reporter, the symptom and the first evidence. Use one shared channel.
2. **Contain, do not diagnose.** If credentials may be involved, rotate them
   ([`CREDENTIAL_ROTATION.md`](./CREDENTIAL_ROTATION.md)). If an account is compromised, revoke its
   sessions. If a route is being abused, disable it or tighten its rate limit.
3. **Preserve evidence** before changing state: export the relevant `audit_events` rows, the
   request IDs from logs, and the readiness snapshot.
4. **Declare** the severity and the incident owner in the shared channel.
5. **Tell the owner** of the system. Do not post details to public channels.

## 3. Diagnose

| Question                      | Where to look                                                          |
| ----------------------------- | ---------------------------------------------------------------------- |
| Is the platform healthy?      | `GET /api/health/ready`, `/status`                                     |
| What changed?                 | Deployment log, `git log` on the deployed commit, migration count      |
| Who did what?                 | `audit_events` filtered by entity, actor and time                      |
| Was it a request we rejected? | API logs carry `requestId` and a stable error `code`; no personal data |
| Is it one account or many?    | Rate-limit counters, per-account audit history, provider status        |
| Is data intact?               | `npm run db:verify-restore` against a snapshot                         |

## 4. Common incidents

**Suspected credential compromise.** Rotate `AUTH_SECRET` (invalidates every session), then
`MFA_ENCRYPTION_KEY` only if it may have leaked — rotating it invalidates every enrolled second
factor and requires re-enrolment. Rotate provider keys last, after the leak path is closed.

**Data exposure across accounts.** Stop the route, capture the affected rows and the request IDs,
then confirm the authorisation check that failed. Fix, add a regression test that reproduces the
cross-account read, and notify affected users if personal data was disclosed.

**Runaway discovery or duplicate publications.** Pause the scheduler by unsetting
`DISCOVERY_SCHEDULER_SECRET`. Publications are append-only and audited; withdrawal is a reviewer
action with a reason, never a database delete.

**Payment anomaly.** Unset `BILLING_LIVE_ENABLED` immediately; the provider's dashboard is the
source of truth for charges. Do not refund from the application.

## 5. After the fix

1. Confirm readiness is `GO` and the affected journey works end to end.
2. Write the timeline from `audit_events` and logs, not from memory.
3. Add the regression test that would have caught it.
4. Record the follow-up actions with owners in the risk register.
5. For personal-data incidents, decide notification with the owner and legal adviser within the
   statutory window.

## 6. Known gaps

- No rota, no paging, no alerting; detection depends on a user or an operator noticing.
- No log retention policy beyond the provider default.
- No tabletop exercise has been run.
