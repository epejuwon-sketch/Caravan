# From candidate to published opportunity

Discovery produces **candidates**. Publication still requires a human reviewer,
and the database enforces it. This document describes the handover.

```
DISCOVERED ─▶ UNDER_REVIEW ─▶ VERIFIED ─▶ PUBLISHED ─▶ EXPIRED / WITHDRAWN
```

In the schema, a draft opportunity starts at `draft`; the reviewer moves it to
`pending_review`, then `verified`, then `published`. A candidate that is not yet
a draft lives in `discovery_candidates` with status `new`, `duplicate`,
`related`, `ignored`, `error` or `ingested`.

## 1. What discovery guarantees

For every candidate:

- the **exact URL** that was read, and its canonical form;
- the **time** it was read and the **HTTP status**;
- a **content hash**, so a later observation can be compared;
- the **extraction**, including fields it could not read and why
  (`ambiguous`, `invalid`, `not_stated`);
- an **excerpt** of the source text;
- the **run** that produced it and the **method** used (`html`, `rss`,
  `curated_import`, …).

For every draft it creates:

- a **pending** source row (`opportunity_sources.status = 'pending'`);
- **pending** evidence claims for each found field, with the excerpt and location;
- `status = 'draft'` and `published_at = null`.

Discovery never writes `accepted` evidence, never writes `verified` or
`published`, and never updates a record because of a match.

## 2. Reviewer steps

1. **Open the source URL** recorded on the candidate. Do not rely on the
   extraction alone.
2. **Check the candidate against the draft**: title, funder, eligibility, amount
   and currency, opening and closing dates, application URL.
3. **Accept the source** (`acceptSource`) with a note describing what was seen.
   Acceptance requires an active account with a verified email.
4. **Accept or reject each claim** (`acceptEvidenceClaim` / `rejectEvidenceClaim`).
   A claim without an accepted source cannot support verification.
5. **Resolve duplicates**: confirm the candidate is the same programme, or mark it
   distinct. `related` matches are informational; `possible` matches must be
   decided before a second draft is published.
6. **Move the opportunity** `draft → pending_review → verified → published`. The
   publication trigger refuses `verified`/`published` without a human actor, an
   accepted source and fresh evidence.
7. **Record the last-checked date** on the source. The public page shows it.

## 3. What is still missing

- No reviewer console. Steps 3–7 are repository calls today; the UI is a later
  milestone.
- No notification when a new candidate arrives. Reviewers must look.
- No staleness job. A published opportunity is not automatically re-checked or
  downgraded when the funder changes the page; the change log records the change
  on the next run, but a human must act on it.
- No bulk review. Each candidate is decided individually.

These are tracked in `CARAVAN_IMPLEMENTATION_ROADMAP.md`; none of them is
simulated or claimed as working.

## 6. P08 implementation

The workflow described above is now implemented: reviewer grants, evidence decisions, claim
conflicts, duplicate resolution, the verification checklist, publication gated on freshness,
material-change demotion, `withdrawn`, recheck tasks and the `/review` screen. The operational
detail — permission names, CLI commands, freshness thresholds and the sweep behaviour — is in
[`docs/REVIEW_WORKFLOW.md`](REVIEW_WORKFLOW.md). Discovery still never verifies or publishes.
