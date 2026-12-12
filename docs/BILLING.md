# CARAVAN — Subscriptions and Billing

Milestones 11 and the Commercial Launch (pricing, allowances and usage metering). This document
describes what the billing system does, what it deliberately does not do, and where each rule is
enforced. It is written against the code in `src/modules/billing/` and the migrations
`drizzle/0012_billing.sql` and `drizzle/0023_pricing_entitlements.sql`.

## 1. Scope

In scope for this milestone:

- A seven-plan catalogue with integer minor-unit prices in a single published currency.
- A subscription record for an individual or an organisation, with a lifecycle state machine.
- Entitlement resolution: what a user or organisation can do, derived from the subscription.
- An invoice and payment-attempt pipeline that records what was asked and what was reported.
- One payment provider adapter (Paystack) behind a narrow contract, plus a sandbox adapter.
- A signed webhook endpoint and a reconciliation path that ask the provider directly.
- Honest UI: the payment state is shown as it is, never as "connected" when it is not.

Explicitly out of scope, and stated as such in the interface and in this document:

- No live charge is possible from this build: `LIVE_MODE_SUPPORTED` is `false` in `payments/config.ts`.
- No dunning automation, no retry schedule, no refund API, no tax engine.
- Usage is metered and enforced, but overage is never invoiced: reaching a limit refuses the next
  action instead of charging for it.
- No payment provider is configured in development, test or CI.

## 2. Plan catalogue

`src/modules/billing/plans.ts` defines `PLAN_CATALOGUE`, which seeds `subscription_plans`:

| Code            | Description                    | Scope        | Monthly (NGN) | Yearly (NGN) |
| --------------- | ------------------------------ | ------------ | ------------: | -----------: |
| `free`          | Start exploring.               | Individual   |            ₦0 |           ₦0 |
| `starter`       | For individuals.               | Individual   |        ₦3,500 |      ₦35,000 |
| `pro`           | Most popular.                  | Individual   |        ₦9,500 |      ₦95,000 |
| `business`      | For growing teams.             | Organisation |       ₦25,000 |     ₦250,000 |
| `enterprise`    | For established organisations. | Organisation |       ₦75,000 |     ₦750,000 |
| `institutional` | For institutions.              | Organisation |      ₦150,000 |   ₦1,500,000 |
| `custom`        | Tailored agreement.            | Organisation |        quoted |       quoted |

Annual billing is ten months for twelve, so every priced plan saves two months. `annualSavingMinor()`
computes the figure rather than storing it, so the card and the comparison table cannot disagree.

### Allowances

`limits` is a per-plan record. `null` means negotiated and unlimited; a **missing** key means the
plan does not carry that allowance at all, which the interface shows as a dash. The two are not
interchangeable.

| Code            |  Saved | Active applications | AURIELA turns / month |  Seats |
| --------------- | -----: | ------------------: | --------------------: | -----: |
| `free`          |     10 |                   3 |                    20 |      1 |
| `starter`       |     25 |                  10 |                    50 |      1 |
| `pro`           |    100 |                  50 |                   200 |      1 |
| `business`      |    250 |                 100 |                   500 |      5 |
| `enterprise`    |   1000 |                 500 |                 2 000 |     20 |
| `institutional` |   1000 |               1 000 |                 5 000 |     25 |
| `custom`        | `null` |              `null` |                `null` | `null` |

These values are the commercial contract. `tests/unit/pricing.test.ts` asserts them one by one, so
a price or allowance cannot drift without a failing test.

### Capabilities by tier

| Entitlement                                                                                                                                                 | First plan      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| `opportunity.discovery`, `opportunity.search.basic`, `workspace.personal`, `auriela.assistant`                                                              | `free`          |
| `reminders.basic`                                                                                                                                           | `starter`       |
| `reminders.advanced`, `eligibility.explanations`, `matching.advanced`, `applications.insights`                                                              | `pro`           |
| `organisation.seats`, `organisation.shared_workspace`, `organisation.roles`, `organisation.pipeline`, `organisation.applications`, `organisation.reporting` | `business`      |
| `organisation.review_workflow`, `organisation.administration.advanced`, `organisation.reporting.advanced`, `audit.export`                                   | `enterprise`    |
| `institution.configuration`, `integration.api`                                                                                                              | `institutional` |
| `provider.portal`, `support.dedicated`                                                                                                                      | `custom`        |

Rules:

- Prices are integers in the currency's minor unit (`350 000` is ₦3,500.00). Formatting goes through
  `formatMinorUnits()` in `src/lib/money.ts`, which uses the currency's exponent rather than
  assuming two decimal places.
- `custom` has no price. It cannot be bought by checkout; `startCheckout` refuses it.
- Each plan carries `entitlements` (string keys) and `limits` (numeric caps, `null` = unlimited).
- A plan marked `requiresOrganisation` is only sold to an organisation scope.
- The catalogue is reference data: seeding is idempotent and updating a price is a data change, not
  a migration.

## 3. Subscription lifecycle

`src/modules/billing/lifecycle.ts` is a pure state machine over
`pending → active → past_due | cancelled | expired`, with `trialing` and `suspended` reachable where
the transition table allows. Nothing outside the machine may write `subscriptions.status`; the
service layer calls the machine and the database adds a check constraint on the allowed values.

Entitlements are granted only for `active` and `trialing` within their paid period. `past_due`,
`cancelled` (after the period ends), `expired` and `suspended` fall back to the free plan.

### Cancellation

- `cancelSubscription` with `immediately: false` sets `cancelAtPeriodEnd`. Access continues to the
  end of the paid period and the record is not deleted.
- `cancelSubscription` with `immediately: true` is only allowed while the subscription is unpaid
  (`pending`). It ends the record now; nothing was paid, so nothing is refunded.
- `resumeSubscription` clears `cancelAtPeriodEnd` before the period ends.

### Plan changes

- A downgrade is recorded as `pending_plan_id` and applied at the next successful renewal.
- An upgrade (or an interval change) starts a new checkout. The new plan applies when that payment
  is verified; the old subscription is superseded at that point, never before.
- Checkout refuses to replace an existing subscription unless the caller passes the id of the
  subscription being superseded, so a stale page cannot silently create a second paid subscription.

## 4. Entitlements

`getEffectiveEntitlements()` resolves, in order:

1. The scoped subscription, if it grants entitlements right now.
2. Otherwise the free plan.

The result carries `plan`, `entitlements`, `limits`, `fromSubscription` and the reason. Callers that
gate a feature ask for an entitlement key, never for a plan code. Organisation entitlements and
personal entitlements are separate scopes: an organisation plan never grants personal entitlements
and vice versa.

Limits are enforced at the point of use. Exceeding a limit returns a refusal that names the figure;
nothing is silently truncated and nothing already stored is deleted.

## 4a. Usage metering and allowances

Two kinds of allowance exist, and they are measured differently.

| Kind  | Metrics                                                            | How it is measured                        |
| ----- | ------------------------------------------------------------------ | ----------------------------------------- |
| Stock | `saved_opportunities`, `active_applications`, `organisation_seats` | Counted live from the records themselves  |
| Flow  | `auriela_turns`                                                    | A counter in `usage_counters`, per period |

Counting a stock live means the figure cannot drift from the rows the person can see: unsaving an
opportunity or withdrawing an application frees the slot immediately. A flow is a counter because
the thing it measures (a model call) leaves no row to count.

`src/modules/billing/usage.ts`:

- `usagePeriodFor(plan, now)` returns the subscription period when there is one, otherwise the UTC
  calendar month. Free allowances therefore reset on the first of the month; paid allowances reset
  with the paid period.
- `consumeUsage()` inserts a `usage_events` row and increments `usage_counters` inside one
  transaction that first takes a row lock on the owning user or organisation
  (`withUsageLock`). The increment is guarded in SQL (`used = used + 1 where used < limit`), so
  concurrent requests cannot exceed a ceiling. An `idempotencyKey` makes a retried request count
  once.
- `releaseUsage()` gives a consumed unit back when the work it paid for did not happen (for example
  the model provider failed). It never drives a counter below zero.
- `countLiveUsage()` is the single definition of each stock metric, used both for enforcement and
  for the usage interface.

`src/modules/billing/allowances.ts` resolves **whose** counter a person's action draws from: their
own, or the organisation's when they belong to one with an organisation plan. A member of a Business
organisation gets the organisation's 250 saved opportunities and 5 seats; a member of an
organisation with no subscription keeps their personal allowance.

### Where each limit is enforced

| Limit               | Enforced in                                                                      |
| ------------------- | -------------------------------------------------------------------------------- |
| Saved opportunities | `toggleSavedOpportunity` (`workspace/saved.ts`)                                  |
| Active applications | `createApplication` (`workspace/applications.ts`), inside the create transaction |
| Seats               | `inviteMember` (`organisations/service.ts`); a pending invitation holds its seat |
| AURIELA turns       | `sendMessage` (`auriela/chat.ts`); released if the provider call fails           |

A refusal is a first-class outcome (`code: 'limit_reached'` with `used`, `limit`, `upgradeTo`), not
an exception, so each surface can explain the ceiling in its own words.

### Reading usage

- `/billing` and `/organisations/[slug]/billing` render `UsageMeter` from `loadUsageSummary()`.
- `GET /api/account/usage` returns the same figures as JSON for the signed-in person. The optional
  `organisationId` must name an organisation the caller belongs to; any other id answers `404`, so
  changing the identifier cannot widen access.

## 4b. Public pricing and sales enquiries

- `/pricing` is public. It reads the catalogue from the database and falls back to
  `PLAN_CATALOGUE` when no database is configured, saying so rather than showing invented data.
- Anonymous visitors see "Sign in to subscribe" instead of a checkout button. Nothing on the page
  activates a plan.
- The comparison table is generated from `COMPARISON_ROWS` and the same `limits` the server
  enforces, so the page cannot advertise a ceiling the code does not apply.
- "Contact sales" writes a `sales_enquiries` row (`submitSalesEnquiry`): validated, rate limited to
  three per address per hour, stored, and audited. It creates no subscription, no invoice and no
  charge, and the interface says so.
- The confirmation is honest about delivery: it reports whether staff were notified, or that the
  enquiry is stored but no notification was delivered. It never promises a reply nobody can send.

### The sales inbox

Enquiries are worked in `/admin/billing/enquiries`, behind `platform.sales.manage` (owners and
admins). The nav link follows that permission, not the review-queue role, because the inbox holds
members of the public's contact details.

| Concern    | Rule                                                                                                       |
| ---------- | ---------------------------------------------------------------------------------------------------------- |
| Statuses   | `new → reviewing → contacted → qualified → converted` or `declined`, from any open status                  |
| Moves      | `allowedTransitions()` is the single definition; anything else is refused (`conflict`)                     |
| Assignment | Only a user who holds `platform.sales.manage`; clearing it is its own event                                |
| Notes      | Staff-only, 1–4,000 characters; the body is never copied into the audit log                                |
| History    | `sales_enquiry_events` is append-only: `created`, `assigned`, `unassigned`, `status_changed`, `note_added` |
| Audit      | Every action writes an `audit_events` row; opening an enquiry records `sales.enquiry.viewed`               |
| Search     | The term is escaped before it reaches `ILIKE`, so `%` and `_` are data, not patterns                       |
| Pagination | Capped at 50 rows per page                                                                                 |

Staff notification is an in-app notification per enquiry per staff member, made idempotent by the
partial unique index `notifications_sales_enquiry_key` on `(user_id, entity_id)`. A retried or
duplicated submission cannot produce a second notification.

### Choosing a plan

`/pricing` carries the plan and the interval into `/billing/upgrade?plan=…&interval=…`. That page is
a review step, not a checkout:

- The price, the current subscription and every refusal come from the database through
  `previewUpgrade()`. Editing the URL cannot change what is charged.
- An organisation plan asks which organisation the viewer owns; it never guesses. The slug is a
  lookup key, and `organisationBillingScope` re-authorises it, so changing it cannot reach somebody
  else's organisation.
- The blockers it reports are the same ones `startCheckout` enforces: `downgrade`,
  `already_on_plan`, `pending_checkout`, `organisation_required`, `organisation_not_allowed`,
  `unpaid_invoice`. A downgrade names the current plan as the alternative.
- `nextStep` is one of `checkout_ready`, `payment_unavailable`, `contact_sales` or `blocked`. With
  no provider configured the button is disabled and the page says nothing will be charged.
- A blocked change carries no subscription to replace, so a confirm form cannot submit something
  the review screen already refused.

`startCheckout` refuses a second checkout while one is pending (`pending_checkout`), so a double
submit cannot create two invoices for the same intent.

### Usage period archives

`rolloverUsagePeriods()` (called from `runMaintenance`) closes every counter whose period has
ended: it writes a `usage_period_archives` row with the final figure, the number of events, and
whether the two agree (`reconciled`). A mismatch is recorded, not hidden. The archive insert is
`on conflict do nothing` on `(subject, metric, period_start)`, so an interrupted run resumes and a
repeated run closes nothing twice. `loadUsageHistory()` reads the archive newest first.

### Capability coverage

`CAPABILITY_COVERAGE` in `src/modules/billing/gates.ts` states, for every entitlement in the
catalogue, the lowest plan that grants it, where it is enforced, and whether it is operational.
`advertisedButNotOperational()` lists the entitlements a plan advertises that no code enforces
today; `tests/unit/capability-coverage.test.ts` fails if that list drifts from the catalogue.

Paid exports are enforced at the route, not the button:

| Export                                  | Capability               | Lowest plan |
| --------------------------------------- | ------------------------ | ----------- |
| `/organisations/[slug]/security/export` | `audit.export`           | enterprise  |
| `/analytics/export/[report]`            | `organisation.reporting` | business    |

A refusal is `402` with `{ error, entitlement, planCode, upgradeTo }`, so the caller is told what
would unlock it.

## 5. Invoices and payment attempts

- `createInvoice` writes an `invoices` row with line items and integer minor-unit totals. The number
  is unique and prefixed (`CRV-…`); it is an identifier, not a sequence guarantee.
- `startCheckout` creates a `pending` subscription, an open invoice, and one `payment_attempts` row
  per attempt, then asks the provider for an authorization URL.
- An attempt is what CARAVAN asked for. A `payment_transactions` row is what the provider confirmed.
  The two are never conflated in the UI.
- A payment applies once: `applyVerifiedTransaction` locks the attempt, refuses a second application,
  marks the invoice paid, activates or renews the subscription, applies any scheduled downgrade and
  writes an audit event — in one transaction.

### Renewal arithmetic

- A renewal period starts at the current paid-through date when that date is in the future, so
  paying early does not shorten the period.
- An upgrade or interval switch starts a fresh period from the payment time.
- Period length comes from the interval (`month`/`year`) using calendar arithmetic, not 30-day
  approximations.

## 6. Payment provider contract

`src/modules/billing/payments/contract.ts` defines the only surface the rest of the system may use:

| Method                        | Purpose                                            |
| ----------------------------- | -------------------------------------------------- |
| `initialize(input)`           | Create a provider-side payment, return a URL + ref |
| `verify(reference)`           | Ask the provider what happened to a reference      |
| `verifyWebhook(headers, raw)` | Authenticate a webhook and return its event        |

Adapters:

- `paystack.ts` — real HTTP calls to the Paystack API, HMAC-SHA512 webhook verification, timeout and
  non-2xx handling. Live mode is refused by `LIVE_MODE_SUPPORTED` in `config.ts` until a milestone
  explicitly activates it with evidence.
- `stub.ts` — an in-process sandbox adapter used by tests. It is only selected by explicit
  configuration, never as a silent fallback.

`resolvePaymentProvider()` reads the environment and returns either a provider or a reason. An
unknown provider name is reported as unsupported; CARAVAN never falls back to another provider.

Environment (all server-side, never sent to the browser):

```
PAYMENTS_PROVIDER=            # blank = payments disabled; "paystack" | "stub"
PAYMENTS_MODE=sandbox         # sandbox | live (live is refused in this build)
PAYSTACK_SECRET_KEY=          # only read when the provider is paystack
PAYSTACK_WEBHOOK_SECRET=
PAYSTACK_BASE_URL=
PAYMENTS_STUB_SECRET=         # sandbox adapter only; refused in production
```

## 7. Webhooks and reconciliation

Endpoint: `POST /api/webhooks/payments/<provider>`.

1. The raw body is read as text; the signature covers the exact bytes.
2. The adapter verifies the signature. An invalid signature answers `400` and records a rejected
   delivery.
3. A delivery is stored in `payment_webhook_events` keyed by provider event id, so a retry is a
   duplicate, not a second payment.
4. Acknowledged events are reconciled by asking the provider (`verify`) rather than trusting the
   payload, then applied through `applyVerifiedTransaction`.

The browser never decides that a payment succeeded. The checkout return page
(`/billing/checkout/return?reference=…`) calls the same reconciliation path, so a forged return URL
cannot activate a subscription.

## 8. Permissions

| Permission                | Grants                                          |
| ------------------------- | ----------------------------------------------- |
| `self.billing.manage`     | Start, cancel and change the caller's own plan  |
| `org.billing.read`        | See an organisation's plan, invoices and seats  |
| `org.billing.manage`      | Start, cancel and change an organisation's plan |
| `platform.billing.manage` | Read the platform billing console               |

Organisation billing authority comes from organisation membership only. A platform role never
grants it. Billing pages resolve the organisation from its slug and re-authorise from the database;
the slug in a form is a lookup key, never proof of access.

## 9. Audit

Every financial state change writes an `audit_events` row in the same transaction as the change:
checkout started, payment verified, subscription activated, renewed, cancelled, resumed, plan change
scheduled, webhook rejected. The audit writer accepts the transaction handle
(`Pick<AppDatabase, 'insert'>`), which is what makes that atomicity possible.

## 10. Honest interface states

- No provider configured: a banner says payments are not enabled, the checkout form explains it and
  submitting it returns an error rather than a fake success.
- Sandbox: the banner says sandbox, no money can move, and the plan applies only after a verified
  test payment.
- Live: only reachable if a provider is configured and live is explicitly allowed.
- An invoice that is `open` grants nothing. The billing page reads entitlements from the
  subscription, never from the invoice.

## 11. Verification

- `tests/unit/billing.test.ts` — money formatting across currency exponents, lifecycle transitions,
  entitlement resolution, plan catalogue invariants.
- `tests/integration/billing.test.ts` — checkout, activation on verified payment, renewal, early
  payment, scheduled downgrade applied at renewal, upgrade supersede, duplicate webhook delivery,
  invalid signature, IDOR on invoices and subscriptions, audit rows.
- `tests/unit/pricing.test.ts` — the approved prices, allowances and descriptions one by one; the
  annual saving; the tier at which each capability appears; usage period arithmetic; comparison
  table rendering rules.
- `tests/integration/entitlements.test.ts` — saved-opportunity ceiling (and that the first ten
  survive the refusal), application ceiling, withdrawal freeing a slot, AURIELA turn counting and
  idempotency, a concurrent burst that cannot exceed the ceiling, release on failure, seat ceiling
  on invitation, unlimited organisations without a subscription, usage summary shape, and the
  sales-enquiry form including its rate limit.
- `tests/e2e/billing.spec.ts` — public catalogue prices, honest disabled-payment state, invoice
  isolation between users, organisation billing closed to members, owner-only platform console.
- `tests/integration/sales-enquiries.test.ts` — public submission, field errors, per-address rate
  limit, staff notification idempotency, inbox authorisation, filtering, wildcard escaping,
  page-size cap, status transitions (accepted, refused, unauthorised), assignment rules, note
  storage without audit leakage, history order.
- `tests/integration/entitlement-gates.test.ts` — free plan refusal with the plan that unlocks it,
  Business granting reporting but not audit export, Enterprise granting both, an expired
  subscription granting nothing, and isolation between two organisations.
- `tests/integration/upgrade-preview.test.ts` — unknown plan, price read from the catalogue,
  organisation requirement, personal-plan refusal on an organisation scope, scope authorisation,
  downgrade blocker with alternative, upgrade supersede, pending-checkout blocker, honest payment
  state, and an unpriced plan treated as a conversation.
- `tests/integration/usage-rollover.test.ts` — archiving a closed period, leaving a live one alone,
  idempotency, resuming an interrupted run, recording a counter/event mismatch, bounded history,
  and the maintenance step.
- `tests/unit/capability-coverage.test.ts` — every catalogue entitlement documented, the required
  plan matching the catalogue, no enforcement claimed for a missing capability, and the
  advertised-but-missing list held explicit.
- `tests/e2e/billing-upgrade.spec.ts` — plan and interval surviving sign-in, the catalogue price on
  the review page, the honest disabled-payment state, the organisation question, and an unknown
  plan refused plainly.
- `tests/e2e/sales-inbox.spec.ts` — public submission to staff follow-up: the confirmation, a member
  refused, and staff assigning, moving, noting and reading the history.
- `tests/e2e/billing.spec.ts` — public catalogue prices, honest disabled-payment state, invoice
  isolation between users, organisation billing closed to members, owner-only platform console.

## 12. Known limitations

1. No live payments are possible in this build; live mode is refused by code.
2. No refunds, no proration credits, no tax calculation, no multi-currency pricing per plan.
3. Dunning is recorded (`past_due`) but not automated: nothing retries a failed charge.
4. Usage is metered per period and enforced, but overage is not invoiced. A closed period is
   archived with its final figure; nothing turns the archive into a bill.
5. The sandbox adapter is not a provider; it proves the pipeline, not a commercial integration.
6. Sales enquiries have no email delivery. Staff are notified in-app only, and the confirmation
   says so rather than promising a reply.
7. The sales inbox has no bulk actions, no owner-queue routing rules and no SLA timer.
8. Six advertised capabilities still have no implementation (`matching.advanced`,
   `organisation.administration.advanced`, `organisation.reporting.advanced`,
   `reminders.advanced`, `institution.configuration`, `support.dedicated`). The catalogue and the
   coverage table both say so.
