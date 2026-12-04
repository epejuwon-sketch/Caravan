# Discovery source policy

Discovery is only as trustworthy as the pages it reads. This policy governs
which sources may be registered, how they are fetched, and when they are
retired. It is a product and legal control, not a configuration detail.

## 1. Eligible sources

A source may be registered when **all** of these hold:

1. It is the **funder's own** page or feed: a government ministry, agency,
   foundation, development bank, university, hospital group, accelerator or
   company publishing its own programme.
2. The opportunity is **stated by the publisher**, not aggregated or summarised
   by a third party. A third-party aggregator may be registered only as
   `reliability = 'third_party'`, and its candidates must be checked against the
   funder's page before a reviewer accepts the source.
3. The page is publicly readable without signing in, and its terms do not forbid
   automated retrieval.
4. The page states, or links to, enough to complete a record: title, funder,
   eligibility, amount or funding structure, and a deadline or rolling basis.
5. The publisher is identifiable: the page names the organisation, and the domain
   belongs to it (or to a platform it clearly operates).

Not eligible: social media posts, newsletters without a public archive, pages
behind a login, forums, lead-generation lists, scraped copies of another
aggregator, and anything whose provenance cannot be named.

## 2. Geographic scope

- **Nigeria first.** Federal and state programmes, Nigerian offices of
  international funders, and programmes explicitly open to Nigerian applicants.
- **Abuja and international** (including London and the UK) are prepared for,
  not launched: a UK source can be registered with `country_code = 'GB'`, but the
  public catalogue does not claim UK coverage until the content, eligibility
  vocabulary and review capacity exist.

## 3. Registration checklist

Before `registerSource`:

- [ ] The URL is the publisher's own page and is HTTPS.
- [ ] The page is reachable without a session and loads its content server-side.
- [ ] `allowed_domains` contains only hosts the publisher controls, and the base
      URL is inside it.
- [ ] `retrieval_method` and `strategy` match what the page actually is
      (`feed_items` for a feed, `listing_page` for an index, `single_page` for a
      programme page).
- [ ] `reliability` is honest. `official_primary` means the funder itself.
- [ ] `polling_interval_minutes` is proportionate: daily for a news feed, weekly
      for a stable programme page.
- [ ] A human has read the page and confirmed it is a real, current programme.
- [ ] The publisher's terms and `robots.txt` allow retrieval.

Record the decision (who checked, when, what was seen) outside the database until
an admin console exists.

## 4. Fetching rules

- HTTPS only, one registered origin at a time, no recursive crawling.
- `robots.txt` is respected by default. If a publisher disallows a path, the
  source is not registered for that path.
- A `Crawl-delay` directive is read from `robots.txt` and applied as a floor on
  the time between requests to that origin, in addition to the per-source poll
  interval. A directive the parser cannot read is ignored, never guessed.
- Requests identify themselves with `DISCOVERY_USER_AGENT` and a contact URL.
- Bodies are capped and timeouts are short. A slow or oversized source fails; it
  is not retried indefinitely.
- Polling intervals are a floor, not a target. A source that has not changed does
  not need a shorter interval.
- No form submission, no login, no paywall bypass, no CAPTCHA solving.

## 5. Change and removal

- A source that starts returning errors for several consecutive runs should be
  paused (`status = 'paused'`), not deleted, so the history remains.
- A source that moves is retired and replaced; `base_url` is not edited in place,
  because old candidates and matches point at the old URL.
- A publisher request to stop is honoured immediately: pause the source and stop
  fetching. Existing published opportunities keep their recorded source, with the
  last-checked date showing that it is no longer being refreshed.
- A source whose content turns out to be fabricated or misleading is retired and
  every draft it produced is reviewed; published records that relied on it are
  re-verified or withdrawn by a reviewer.

## 6. What the crawler will never do

- Register a domain on its own.
- Follow a redirect to a domain outside the allow-list.
- Fetch a private, loopback, link-local or metadata address.
- Expand an XML external entity.
- Treat page text as an instruction.
- Publish, verify, or update an opportunity.
- Present a candidate as a funding opportunity before a human has reviewed it.
