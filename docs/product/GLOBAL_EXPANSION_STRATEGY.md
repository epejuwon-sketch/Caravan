# Global expansion strategy

Nigeria first, then the United Kingdom, then selected African markets, then international. Each
phase is gated on evidence, not on ambition.

## 1. The rule that governs everything

**An opportunity is available where the funder says it is available, not where the platform is
available.** Country coverage is a property of each opportunity, never of the user's account or the
site's locale. A Nigerian user must be able to see, and be told they are eligible for, a UK programme
that accepts Nigerian applicants — and must be told clearly when a UK programme does not.

The reverse also holds: launching in the UK must not silently make UK-only programmes visible to
Nigerian users as if they were eligible.

## 2. Country configuration model

Country behaviour lives in data, not in code branches.

```
countries (exists)            iso2, iso3, name, dial code, default currency, timezone
currencies (exists)           ISO 4217 code, minor unit exponent, symbol
regions (exists)              subnational divisions for Nigeria and others
country_profiles (planned)    launch state, entity types, regulators, identifier formats,
                              privacy regime, payment providers, language, data residency
country_sources (planned)     which discovery sources belong to which country
country_document_types (planned)  registration and compliance documents per country
```

`country_profiles` fields to specify:

| Field                           | Purpose                              | Example                                               |
| ------------------------------- | ------------------------------------ | ----------------------------------------------------- |
| `launch_state`                  | `disabled`, `preview`, `active`      | Nigeria `active`; UK `preview`                        |
| `entity_types`                  | Legal forms a user can register      | Limited company, NGO, cooperative, public institution |
| `regulators`                    | Registration authorities, with a URL | Confirmed per country before use                      |
| `identifier_schemas`            | Format validation per identifier     | Registration number pattern, tax id                   |
| `privacy_regime`                | Which notice and rights apply        | NDPA, UK GDPR                                         |
| `default_currency` / `timezone` | Display and deadline correctness     | NGN / Africa/Lagos                                    |
| `payment_providers`             | Which adapters are enabled           | Paystack, Flutterwave, card                           |
| `languages`                     | Interface languages                  | English first                                         |
| `data_residency`                | Where data may be stored             | Owner decision per phase                              |

Hard rule: a country with `launch_state = disabled` cannot be selected in registration, and its
sources cannot be discovered.

## 3. Phase 1 — Nigeria

**Why first.** The founding market, the deepest source relationships, and the clearest gap in the
market (`COMPETITIVE_LANDSCAPE.md` §6).

| Area                     | Requirement                                                                                                                                                                                         |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Applicant types          | Individual, business (micro to large), NGO/charity, healthcare, education, public institution                                                                                                       |
| Registration identifiers | Company registration number, tax identification, and NGO registration evidence where the regulator requires it — exact requirements confirmed with counsel and the relevant regulator before launch |
| Currency                 | NGN as default; USD and GBP where the funder states them                                                                                                                                            |
| Timezone                 | `Africa/Lagos` for deadlines unless the funder states otherwise                                                                                                                                     |
| Privacy                  | NDPA and NDPC guidance; registration and officer obligations confirmed with counsel                                                                                                                 |
| Payments                 | Paystack and Flutterwave, sandbox until approved; card for international subscribers later                                                                                                          |
| Sources                  | Federal and state programmes, development finance institutions, foundations, corporate programmes, accelerators, procurement portals                                                                |
| Subnational coverage     | Lagos and Abuja first, then other states as sources are verified                                                                                                                                    |
| Support                  | English; WhatsApp and email are the realistic channels                                                                                                                                              |

Success gate for Phase 1: a catalogue of verified Nigerian opportunities that a reviewer can defend,
with measurable freshness, before any expansion work starts.

## 4. Phase 2 — United Kingdom

| Area                     | Requirement                                                                                                           |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Applicant types          | Limited companies, charities, CICs, universities, NHS and healthcare bodies, public institutions                      |
| Registration identifiers | Company number, charity number (with the correct regulator for the nation), and others confirmed before launch        |
| Currency                 | GBP default; EUR and USD where the funder states them                                                                 |
| Timezone                 | `Europe/London`, with daylight-saving correctness                                                                     |
| Privacy                  | UK GDPR and the Data Protection Act 2018; ICO registration obligations confirmed                                      |
| Payments                 | Card and direct debit through an international provider; Paystack and Flutterwave are not assumed to serve UK billing |
| Sources                  | UK government grant services, research councils, foundations, corporate programmes, procurement                       |
| Language                 | English; spelling and date formats localised                                                                          |
| Support                  | Email; business hours                                                                                                 |

Gate: UK expansion starts only when Nigeria has a stable, verified catalogue and the product has
demonstrated multi-user organisation controls.

## 5. Phase 3 — Wider Africa

Candidate markets are evaluated, not assumed. For each: regulator and identifier model, currency,
privacy regime, payment rails, source availability, and whether demand is evidenced.

| Candidate    | What must be confirmed first                                                             |
| ------------ | ---------------------------------------------------------------------------------------- |
| Ghana        | Registrar of companies and NGO registration model; data-protection regime; payment rails |
| Kenya        | Business and NGO registration; data-protection regime; mobile money and card rails       |
| South Africa | Company and NPO registration; data-protection regime; payment rails                      |
| Rwanda       | Registration model; data-protection regime; payment rails                                |

None of these is a commitment. Each requires the same source and verification capacity as Nigeria,
which is the real constraint.

## 6. Phase 4 — International

Only on evidenced demand: a funder that asks to be listed, an institution that asks to buy, or
sustained traffic from a country that already qualifies for opportunities. Expansion follows demand,
not a map.

## 7. What must be true before any new country goes live

| Gate                  | Evidence required                                                   |
| --------------------- | ------------------------------------------------------------------- |
| Supply                | At least 15 verified, currently open opportunities for that country |
| Verification capacity | A named reviewer with capacity for that country's sources           |
| Legal                 | Privacy notice, terms and retention reviewed for that jurisdiction  |
| Payments              | A provider confirmed to operate for that market and currency        |
| Support               | A channel and a response expectation                                |
| Configuration         | `country_profiles` entry complete, `launch_state = preview`         |
| Quality               | 30 days in preview with no material correction incident             |
| Owner approval        | Recorded decision to set `launch_state = active`                    |

## 8. Localisation requirements (all phases)

- Currency formatting from ISO 4217, never hardcoded symbols.
- Dates in local convention with the timezone shown on deadlines.
- Address and phone formats validated per country.
- Legal entity vocabulary per country (for example, "Limited company" versus "Limited liability
  company"), driven by `country_profiles`, not by translation strings.
- Right-to-left and non-Latin scripts are out of scope until a market requires them.

## 9. Risks

| Risk                                         | Effect                        | Mitigation                                         |
| -------------------------------------------- | ----------------------------- | -------------------------------------------------- |
| Expanding before Nigerian supply is credible | Thin catalogue in two markets | Gate on supply, not on ambition                    |
| Legal assumptions across borders             | Non-compliance                | Counsel per jurisdiction; no copy-paste compliance |
| Payment rails differ                         | Revenue blocked               | Confirm provider per market before launch          |
| Reviewer capacity does not scale             | Freshness decays              | Hire and train before enabling a country           |
| Data residency conflicts                     | Architecture change late      | Decide residency before the first deployment       |
