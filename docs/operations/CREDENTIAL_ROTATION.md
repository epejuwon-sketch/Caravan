# Credential rotation

Status: **procedure only. Nothing has been rotated, because nothing is deployed.** Rotation order
matters: rotating the wrong secret first can lock every operator out or invalidate the evidence you
need.

## 1. Inventory

| Secret                       | Used for                       | Rotation effect                                             |
| ---------------------------- | ------------------------------ | ----------------------------------------------------------- |
| `AUTH_SECRET`                | Session and token signing      | Every session is invalidated; users sign in again           |
| `MFA_ENCRYPTION_KEY`         | TOTP secret encryption         | Existing secrets cannot be decrypted; every user re-enrols  |
| `AUTH_GOOGLE_SECRET`         | Google sign-in                 | Sign-in fails until the provider console is updated         |
| `RESEND_API_KEY`             | Transactional email            | Email fails with `http_401`; recorded in `email_deliveries` |
| `PAYSTACK_SECRET_KEY`        | Paystack API and webhooks      | Payments and webhook verification fail                      |
| `PAYSTACK_WEBHOOK_SECRET`    | Paystack webhook signatures    | Webhooks rejected; no charge is created                     |
| `FLUTTERWAVE_SECRET_KEY`     | Flutterwave API                | Payments fail                                               |
| `FLUTTERWAVE_WEBHOOK_SECRET` | Flutterwave webhook signatures | Webhooks rejected                                           |
| `DISCOVERY_SCHEDULER_SECRET` | Scheduled discovery            | Scheduled runs answer `401`                                 |
| `DATABASE_URL` credentials   | Database                       | Application cannot connect                                  |

## 2. Order

1. **Rotate at the provider** and keep the old value valid until the new one is deployed.
2. **Deploy** the new value through the secret store; never commit it.
3. **Verify** with the check that exercises the secret (table in §3).
4. **Revoke** the old value at the provider.
5. **Record** the rotation: date, secret name, who, why, and the verification output.

Rotate `AUTH_SECRET` last when several secrets are compromised at once, because it is the change
that forces every user and operator to sign in again.

## 3. Verification

| Secret                       | Check                                                                              |
| ---------------------------- | ---------------------------------------------------------------------------------- |
| `AUTH_SECRET`                | Sign in, confirm the old session cookie is rejected                                |
| `MFA_ENCRYPTION_KEY`         | Enrol a second factor, sign out, sign in, verify a code                            |
| `RESEND_API_KEY`             | Trigger a password reset; `email_deliveries` shows `sent`                          |
| Payment keys                 | Readiness `checks.payments` reports the expected mode; a test-mode charge succeeds |
| `DISCOVERY_SCHEDULER_SECRET` | `curl -H "Authorization: Bearer …" /api/cron/discovery?limit=1` → 200              |
| `DATABASE_URL`               | `npm run db:status` → `UP_TO_DATE`                                                 |

## 4. Emergency rotation

If a secret may have leaked, rotate first and verify second. For `MFA_ENCRYPTION_KEY` that means
accepting re-enrolment for every account: `mfa:reset` clears one account at a time, and a key change
makes every stored secret unreadable, which the login flow must surface as "enrol again", not as a
crash.

## 5. Known gaps

- No rotation schedule exists; rotation is event-driven only.
- No secret versioning in the application; a bad value fails the feature rather than falling back.
- Payment keys have never been rotated because live billing is not enabled.
