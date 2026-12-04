# Commercial foundation

This document describes what the commercial module does today. It is written to
be checked against the code, not against the ambition. Anything not built is
named as not built.

## Status

| Area                                                 | State                                                                    |
| ---------------------------------------------------- | ------------------------------------------------------------------------ |
| Plan catalogue (six plans)                           | Implemented, seeded as proposals                                         |
| Entitlement catalogue and evaluation                 | Implemented, unit and database tested                                    |
| Limit enforcement on applications and readiness      | Implemented for the free allowance                                       |
| Organisation billing permissions                     | Implemented (`organisation:billing_view`, `organisation:billing_manage`) |
| Price approval with separation of duties             | Implemented                                                              |
| Subscriptions, cancellation, suspension, plan change | Implemented                                                              |
| Usage metering (`saved_opportunity`)                 | Table and service implemented; no feature records usage yet              |
| Invoices                                             | Implemented for manual/operator use; no tax treatment agreed             |
| Paystack checkout and webhooks                       | Implemented in **test mode only**                                        |
| Flutterwave checkout and webhooks                    | Implemented in **test mode only**                                        |
| Live billing                                         | Not implemented. Checkout refuses live keys.                             |
| Proration, tax, dunning automation, refunds          | Not implemented                                                          |
| Email receipts                                       | Not implemented (no mail transport in this build)                        |

## Plans

`src/modules/commercial/plans/catalogue.ts` holds the six plans: Free,
Starter ($19), Pro ($49), Business ($99), Enterprise ($249) and Institutional
(custom). The dollar figures are **proposals**. They are seeded as draft prices
and are never offered until a price is submitted, approved by a second person
and activated.

Seeding (`npm run db:seed`) is idempotent. It never activates a plan or a price.

## Entitlements

`src/modules/commercial/entitlements/catalog.ts` is the single source of truth
for feature keys, limits, the free allowance and whether a capability is
available or merely planned. A planned capability evaluates to `allowed: false`
no matter what a plan row says, so a plan cannot promise something that does not
exist.

Access states:

- `free` — no live subscription, or a checkout that has not completed.
- `paid` — active or trial subscription inside its period.
- `grace` — `past_due`; paid features continue while the provider retries.
- `read_only` — suspended, expired, or a cancelled subscription whose period
  has ended. Limits fall back to the free allowance and the plan is reported as
  `null`, because a lapsed plan is history rather than a current entitlement.

`requireEntitlement` counts usage and refuses with `FORBIDDEN` when a limit is
exhausted. Application creation and readiness assessment creation call it. The
usage subject is resolved from membership, so any active member is counted; the
action itself still checks the permission it needs.

## Money

All amounts are integer minor units. `src/modules/commercial/money.ts` refuses
fractional, negative and oversized values, sums without floating point, and
formats without converting through a float. Provider payloads are converted
conservatively: Paystack sends kobo, so its amount is parsed as an integer;
Flutterwave sends major units, so its amount is converted and any third decimal
place is refused.

## Providers

Both adapters are built with `mode`, and `createCheckout` throws
`PaymentSafetyError` unless the mode is `TEST`. A live key therefore cannot start
a charge even if one is pasted into the environment.

Webhook handling verifies the signature on the raw body before anything is
parsed, records the event, and is idempotent on `(provider, provider_event_id)`.
A verified event may activate a subscription only when its amount and currency
match the price that was agreed.

## Invoices

An invoice is a request for payment. `issueInvoice` does not prove payment.
`applyPayment` refuses overpayment and currency mismatches, and the database
constraints (`invoices_paid_not_above_total`, `invoices_paid_status_fully_settled`)
enforce the same rules underneath the service. Invoices are not tax invoices.

## API

| Route                                        | Purpose                                            |
| -------------------------------------------- | -------------------------------------------------- |
| `GET /api/v1/plans`                          | Public plan catalogue with price status            |
| `GET /api/v1/entitlements`                   | The signed-in subject's plan and decisions         |
| `GET/POST /api/v1/subscriptions`             | List subscriptions, start a test checkout          |
| `GET /api/v1/subscriptions/:id`              | Subscription detail and events                     |
| `POST /api/v1/subscriptions/:id/cancel`      | Request or withdraw cancellation                   |
| `POST /api/v1/subscriptions/:id/plan-change` | Schedule a plan change                             |
| `GET /api/v1/organisation/:id/billing`       | Organisation billing view                          |
| `POST /api/v1/usage`                         | Record a metered usage event                       |
| `POST /api/v1/billing/webhooks/:provider`    | Provider webhook (signature is the authentication) |
| `GET/POST /api/v1/admin/commercial`          | Provider status and subscription oversight         |
| `POST /api/v1/admin/prices`                  | Create a price draft                               |
| `POST /api/v1/admin/prices/:id`              | Submit, approve, reject, activate or retire        |
| `POST /api/v1/admin/subscriptions`           | Grant, suspend, reinstate or revoke                |

Administrative routes require `commercial.manage`, a reviewer permission that is
never granted by default.

## Screens

- `/pricing` — public, shows every plan, labels each price by status, and lists
  capabilities that are positioned but not built.
- `/account/billing` — current plan, limits, invoices, cancellation and plan
  change. No payment is taken.
- `/admin/commercial` — provider mode, pending approvals, catalogue status.

## Environment

See `.env.example`: `PAYSTACK_*`, `FLUTTERWAVE_*` and `BILLING_LIVE_ENABLED`.
The keys are optional. With none set, both adapters report `NOT_CONFIGURED` and
checkout is refused.

## Deliberate gaps

- No live provider account, no production webhook endpoint registered.
- No proration for mid-period changes; changes take effect at renewal.
- No dunning schedule, retry policy or refund flow.
- No tax, VAT or invoice numbering agreed with an accountant.
- No receipt email.
- Usage is recorded but not produced by a user-facing feature yet.
