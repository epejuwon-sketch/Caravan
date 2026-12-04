# Pricing strategy

> **Every price in this document is a recommendation awaiting owner approval.** Nothing is
> implemented, no payment provider is connected, and no customer has been charged.

## 1. What changed since the foundation document

`docs/engineering/REPOSITORY_BASELINE.md` recorded the earlier placeholder structure of $19, $49,
$99, $249 and custom. This document refines that into six named tiers and explains the change:

- a **$9-class entry tier** is added, because the gap between free and $19 is where most Nigerian
  individual and micro-business users sit;
- the four figures map to Pro ($19), Business ($49), Enterprise ($99) and the Institutional floor
  ($249);
- **Custom** is not a separate tier; it is the contracting mechanism for Institutional and
  Enterprise agreements above the published ceiling.

No earlier figure is contradicted; the structure is made explicit.

## 2. Pricing principle

Charge for **workflow and control**, not for **seeing opportunities**.

Evidence from `COMPETITIVE_LANDSCAPE.md`: UK and US government portals are free (S3, S4), an NGO
content library is $199/year with frequent deep discounts (S5), Candid charges from $1,199/year for
data depth (S2), and Instrumentl sells workflow at a four-figure annual price (S1). Gating the
catalogue would put CARAVAN in a price fight it cannot win and would undermine the trust claim that
the catalogue exists to prove.

Therefore: **the verified catalogue is free. Paid tiers sell matching, documents, tracking, alerts,
seats and reporting.**

## 3. Proposed tiers

Prices are per month unless stated. NGN prices are set for the Nigerian market and reviewed
quarterly; USD prices apply outside Nigeria. Indicative USD equivalents of NGN prices assume an
exchange rate that must be confirmed on the day and are shown only for comparison.

| Tier              | NGN / month   | USD / month | Annual (2 months free) | Target customer                                    |
| ----------------- | ------------- | ----------- | ---------------------- | -------------------------------------------------- |
| **Free**          | ₦0            | $0          | —                      | Anyone evaluating the platform                     |
| **Starter**       | ₦7,500        | $6          | ₦75,000 / $60          | Individual applicants, micro-businesses            |
| **Pro**           | ₦15,000       | $19         | ₦150,000 / $190        | Active individual applicants, founders, small NGOs |
| **Business**      | ₦39,000       | $49         | ₦390,000 / $490        | SMEs, NGOs, clinics with a team                    |
| **Enterprise**    | ₦79,000       | $99         | ₦790,000 / $990        | Multi-team companies, large NGOs                   |
| **Institutional** | from ₦199,000 | from $249   | Annual contract        | Universities, hospitals, agencies, corporates      |

Enterprise includes 5 seats; additional seats are proposed at ₦12,000 / $15 per seat per month.
Institutional pricing is negotiated above the floor and always contracted annually with invoicing.

## 4. Entitlements

Limits are enforced server-side. A limit shown in the interface but not enforced in the API is a
defect, not a feature.

| Capability                      | Free          | Starter   | Pro       | Business       | Enterprise            | Institutional |
| ------------------------------- | ------------- | --------- | --------- | -------------- | --------------------- | ------------- |
| Browse the verified catalogue   | unlimited     | unlimited | unlimited | unlimited      | unlimited             | unlimited     |
| Saved opportunities             | 5             | 20        | unlimited | unlimited      | unlimited             | unlimited     |
| Eligibility assessments / month | 3             | 15        | 50        | unlimited      | unlimited             | unlimited     |
| Application workspaces          | 1             | 3         | 10        | unlimited      | unlimited             | unlimited     |
| Document storage                | —             | 2 GB      | 10 GB     | 50 GB          | 200 GB                | negotiated    |
| Document expiry tracking        | —             | —         | yes       | yes            | yes                   | yes           |
| Deadline alerts                 | weekly digest | weekly    | daily     | daily + custom | daily + custom        | negotiated    |
| Organisation profile            | —             | —         | yes       | yes            | yes                   | yes           |
| Organisation verification       | —             | —         | 1         | 3              | 10                    | negotiated    |
| Team seats                      | 1             | 1         | 2         | 5              | 20                    | negotiated    |
| Role-based access               | —             | —         | —         | yes            | yes                   | yes           |
| Reporting and export            | —             | —         | basic     | standard       | advanced              | custom        |
| Audit export                    | —             | —         | —         | —              | yes                   | yes           |
| API access                      | —             | —         | —         | —              | later                 | later         |
| SSO                             | —             | —         | —         | —              | later                 | later         |
| Support                         | community     | email     | email     | priority email | priority + onboarding | named contact |

## 5. Upgrade triggers

The product should create a reason to upgrade at the moment of need, not by hiding the catalogue.

| Trigger                                   | From → to                  | Mechanism                          |
| ----------------------------------------- | -------------------------- | ---------------------------------- |
| Second application in progress            | Free → Starter             | Workspace limit reached            |
| Document set incomplete or expiring       | Starter → Pro              | Expiry tracking and larger storage |
| Second team member needs access           | Pro → Business             | Seat limit reached                 |
| Organisation verification needed          | Pro → Business             | Verification allowance             |
| Multiple business units or audit export   | Business → Enterprise      | Seats and reporting                |
| Procurement, SSO or invoicing requirement | Enterprise → Institutional | Contract                           |

## 6. Payment cost and margin

Payment providers publish fee schedules that are rendered dynamically on their pricing pages; this
audit could not capture a stable quoted percentage, so **no provider fee is asserted here.** Obtain
the current schedule in writing before modelling margin.

The margin relationship is:

```
net_revenue        = gross − provider_fee(gross) − fixed_fee
contribution       = net_revenue − hosting − storage − AI − support
gross_margin_%     = contribution / gross
```

The dominant variable cost is **human verification**, not infrastructure. A tier that encourages
heavy review consumption without paying for it destroys margin, which is why the free tier is
bounded by _workflow_ limits rather than by catalogue access.

### Illustrative sensitivity (hypothetical, not a forecast)

Arithmetic only, to show how sensitive a $19 subscription is to provider fees. These are not quotes
and not predictions.

| Provider fee assumption | Net from $19 | Net from $49 |
| ----------------------- | ------------ | ------------ |
| 1.5% + $0.10            | $18.62       | $48.17       |
| 3.0% + $0.30            | $18.13       | $47.23       |
| 4.5% + $0.50            | $17.65       | $46.30       |

A subscription business at these price points is not destroyed by payment fees. It is destroyed by
review cost per listing exceeding revenue per subscriber, which is why
`BUSINESS_MODEL.md` §2 makes cost per verified listing the first measurement.

## 7. Discounting policy (proposed)

| Situation                  | Policy                                                               |
| -------------------------- | -------------------------------------------------------------------- |
| Annual payment             | Two months free, standard                                            |
| Nonprofit or education     | 20% off Business and above, on evidence of status                    |
| Startup under a stated age | 50% off Pro for the first year, capped                               |
| Promotional launch         | Time-boxed, never below cost, never presented as the permanent price |
| Enterprise multi-year      | Negotiated, with a floor at Institutional minimum                    |

Rule: a discount must never be used to hide a price that is wrong for the market. If a tier does not
sell at its published price, change the tier, not the discount.

## 8. Risks

| Risk                                | Effect                           | Mitigation                                                                     |
| ----------------------------------- | -------------------------------- | ------------------------------------------------------------------------------ |
| Nigerian price sensitivity          | Low conversion at $19            | NGN pricing, Starter tier, annual discount, service revenue                    |
| Currency movement                   | NGN revenue shrinks in USD terms | Review quarterly; price NGN independently of FX                                |
| Free-tier abuse (multiple accounts) | Cost without revenue             | Limit by verified identity and device signals; never by punitive friction      |
| Discount spiral                     | Anchors price low permanently    | Time-boxed promotions only; publish the standard price                         |
| Competitor free offering            | Price pressure                   | Compete on workflow; consider a permanently free tier that is genuinely useful |
| Payment failure and chargebacks     | Revenue leakage                  | Provider-confirmed state, dunning, clear cancellation                          |
| Institutional procurement           | Long cycles                      | Annual contracts, invoicing, security documentation ready                      |

## 9. Validation plan (before any price is finalised)

1. Interview 15–20 target users across the four segments about what they currently spend on
   application preparation, not about what they would pay for a subscription.
2. Run a priced landing-page test for Pro and Business with real traffic before building billing.
3. Measure review cost per listing for 30 days.
4. Compare conversion at ₦15,000 versus $19 for Nigerian users.
5. Only then set the price and implement entitlements (P13) and sandbox payments (P14).

## 10. Approval checklist

- [ ] Owner approves tier names and structure.
- [ ] Owner approves NGN and USD price points.
- [ ] Legal and tax review of subscription terms, refunds and VAT treatment.
- [ ] Provider fee schedule obtained in writing.
- [ ] Cost per verified listing measured.
- [ ] Validation plan executed.
- [ ] Only then: billing implementation, still sandbox first.
