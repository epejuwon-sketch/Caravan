# CARAVAN public platform (P03)

The public website and platform entry experience built on the P02 foundation. It is a content and
navigation layer only: there are no accounts, no opportunity catalogue, no applications and no
payments.

## Routes

| Route                                                                                                                          | Purpose                                                                                                      | Rendering          |
| ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | ------------------ |
| `/`                                                                                                                            | Homepage: positioning, applicant pathways, the seven-step journey with honest availability, trust rules, FAQ | Dynamic            |
| `/about`                                                                                                                       | What CARAVAN is and is not, operating principles, who operates it                                            | Dynamic            |
| `/how-it-works`                                                                                                                | The full journey, the opportunity lifecycle, verification and evidence rules                                 | Dynamic            |
| `/who-we-serve`                                                                                                                | Index of the seven applicant pathways                                                                        | Dynamic            |
| `/for-individuals`, `/for-startups`, `/for-businesses`, `/for-ngos`, `/for-healthcare`, `/for-education`, `/for-organisations` | Per-pathway funding needs, platform role, relevant categories, eligibility caveat                            | Dynamic            |
| `/opportunities`                                                                                                               | Category filter plus an honest empty state; the catalogue arrives in P06                                     | Dynamic            |
| `/contact`                                                                                                                     | Contact form with server-side validation; delivery is not configured                                         | Dynamic            |
| `/privacy`, `/terms`, `/cookies`                                                                                               | Preliminary legal drafts, clearly labelled                                                                   | Dynamic            |
| `/status`                                                                                                                      | Operational readiness report (`noindex`)                                                                     | Dynamic            |
| `/sitemap.xml`, `/robots.txt`, `/opengraph-image`                                                                              | SEO surfaces                                                                                                 | Static / generated |

## Content model

All copy lives in `src/content/`, never inside components:

- `site.ts` — name, description, positioning, account and contact delivery status.
- `navigation.ts` — primary and footer navigation, including planned items.
- `applicant-types.ts` — the seven pathways (needs, platform role, categories, caveat, route).
- `funding-categories.ts` — eleven funding categories with summaries and typical support.
- `faqs.ts` — homepage and how-it-works questions.
- `journey.ts` — the seven-step journey with `available` / `planned` status.
- `legal.ts` — privacy, terms and cookies drafts with `draftDate`.
- `pages.ts` — the public page registry that drives metadata, sitemap and link checks.
- `opportunities.ts` — the public catalogue, currently an empty list.

Adding a page means adding a registry entry in `pages.ts`, a route file, and a component that reads
the entry. `tests/unit/content-integrity.test.ts` asserts registry uniqueness and coverage.

## Honesty rules enforced by tests

- No testimonials, reviews, customer counts, awards or "trusted by" claims in content.
- No funding amounts, prices or currency figures.
- Every journey step except the first is marked `planned`; the first is `available`.
- Legal documents state that they are preliminary drafts, carry a draft date, and are not legal
  advice.
- The opportunity catalogue is empty and the page says so; no sample records exist.
- The contact form never reports a successful send while delivery is unavailable.

## Contact form and API

`POST /api/contact` (`src/app/api/contact/route.ts`) accepts JSON:

```json
{ "name": "…", "email": "…", "subject": "general", "message": "…", "consent": true }
```

| Condition                                          | Response                                                                                               |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Valid message                                      | `503 NOT_CONFIGURED` — "Message delivery is not configured in this build. Nothing was sent or stored." |
| Validation failure                                 | `400 BAD_REQUEST` with `details.fields` per field                                                      |
| Body over 16 KB                                    | `413 BAD_REQUEST`                                                                                      |
| Non-JSON content type or malformed JSON            | `400 BAD_REQUEST`                                                                                      |
| `Origin` header not matching the request host      | `403 FORBIDDEN`                                                                                        |
| More than 5 submissions per address per 10 minutes | `429 RATE_LIMITED` with `Retry-After`                                                                  |
| Filled honeypot field (`company`)                  | `400 BAD_REQUEST`                                                                                      |
| `GET`                                              | `405` with `Allow: POST`                                                                               |

Validation is shared between client and server through `src/modules/contact/schema.ts`. The server
result is authoritative. Logs record the subject and request ID only — never the message body or
email address.

Delivery is a deliberate absence, not a stub: there is no email provider, no queue and no storage.
Wiring delivery is part of P18 (notifications), and the route must change from `NOT_CONFIGURED` to a
real transport at that point.

## SEO

- `src/lib/seo.ts` builds canonical, Open Graph and Twitter metadata from the page registry.
- `app/sitemap.ts` publishes every registry page; `/status` and `/api/*` are excluded.
- `app/robots.ts` disallows `/api/`, `/status`, `/account`, `/admin`, `/dashboard`.
- `app/opengraph-image.tsx` generates the share image; page metadata references `/opengraph-image`.
- Absolute URLs come from `APP_URL`. No production domain is invented.

## Rendering mode: why every page is dynamic

The proxy issues a per-request CSP nonce and `script-src` uses `'nonce-…' 'strict-dynamic'`. Next.js
only attaches that nonce to script tags during dynamic rendering. Static prerendering produced HTML
whose scripts failed the nonce check, so client components never hydrated in the production build.
`src/app/layout.tsx` therefore sets `export const dynamic = "force-dynamic"`.

Trade-off: no CDN or full-route caching for HTML. Revisiting this belongs to the frontend completion
stage (P19), where either a hash-based CSP for static pages or a deliberate caching strategy can be
chosen with evidence.

## Accessibility baseline

Tested: one `h1` per route, no skipped heading levels, skip link as the first focus stop, visible
focus outline, programmatic labels on every form field, live-region status and alert messages, mobile
menu with `aria-expanded` / `aria-controls`, Escape to close with focus returned to the trigger, and
no horizontal overflow at 390, 834 and 1440 px.

Not tested: full WCAG 2.2 AA conformance, screen-reader passes, colour-contrast measurement across
every state, zoom to 200%, reduced-motion behaviour. Those belong to P19.

## Tests

- `tests/unit/content-integrity.test.ts` — honesty rules, pathway and category cross-references,
  registry integrity.
- `tests/unit/contact-schema.test.ts` — validation, trimming, honeypot, consent.
- `tests/unit/seo.test.ts` — canonical, Open Graph, sitemap and robots.
- `tests/api/contact.test.ts` — status codes, rate limit, origin check, size limit, no echo of
  personal data.
- `tests/e2e/public.spec.ts` — every route, metadata, sitemap/robots, empty state, contact flow,
  link resolution.
- `tests/e2e/accessibility.spec.ts` — structure, headings, labels, mobile and tablet behaviour.

## Not included

Accounts and sign-in, opportunity records, search, applications, documents, notifications,
subscriptions, payments, analytics, admin, background jobs, deployment.
