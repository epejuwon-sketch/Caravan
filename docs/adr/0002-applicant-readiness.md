# ADR-0002 — Applicant readiness, funding statements and next actions

- **Status:** Accepted (P06 readiness stage)
- **Date:** 2026-12-03
- **Deciders:** Repository owner (programme direction), engineering (implementation)
- **Supersedes:** none

## Context

P06 requires the platform to show a funding amount the way the funder stated it, decide
eligibility against a recorded profile, and give the applicant a next step that follows from
their own data. Three failure modes had to be designed out:

1. Collapsing several stated figures ("up to NGN 5,000,000 per beneficiary", "a pool of NGN
   250,000,000") into one number, which invents a figure nobody published.
2. Treating a model's reading of a page as verification.
3. Inventing urgency, such as a deadline that the funder did not state.

## Decision

1. **Funding statements are first class.** `opportunity_funding_amounts` stores one row per
   stated figure with its kind (`minimum`, `maximum`, `fixed`, `typical`, `per_beneficiary`,
   `programme_pool`, `stated`, `other`), currency, optional beneficiary category and the exact
   wording it was read from. The single `fundingMinMinor` / `fundingMaxMinor` / `fixedAwardMinor`
   columns remain as a summary; the statements are the evidence.
2. **Every extracted statement cites a sentence.** `sentenceAround` keeps the surrounding
   sentence verbatim, and `opportunity_evidence` gained `excerptText`, `excerptStart` and
   `excerptEnd` so a reviewer reads the supporting sentence rather than the whole page.
   `locateExcerpt` re-finds that sentence in the source text at review time.
3. **Readiness is deterministic and versioned.** `src/modules/readiness/rules.ts` evaluates a
   published template against a profile snapshot and the applicant's own claims. The engine is
   pure, has a version (`readiness-1`) and hashes its input, so the same input yields the same
   stored assessment. Nothing in the path calls a model.
4. **A claim is not a verification.** A requirement is either taken from the profile, or claimed
   by the applicant. A claimed document that requires verification stops at `needs_review` and
   the applicant is told a person must look at it. Claim wording is stored as the applicant's own
   statement.
5. **Actions are derived, not generated.** `applicant_actions` rows come from failed or unknown
   eligibility criteria and from missing or unverified readiness requirements. `dueAt` copies the
   opportunity's stated closing date and is `null` for a rolling programme; no other date is
   produced.
6. **Documents are described, not stored, in this stage.** `opportunity_required_documents`
   carries the label, description, applicant type, accepted formats and whether a person must
   check the document. Applicant file upload, scanning and storage remain a later stage.

## Consequences

- The public opportunity page can show each stated amount with its quotation, which makes the
  catalogue honest about figures that are ranges, caps or pools.
- An applicant sees a checklist that cannot silently pass: unverified documents never count as
  ready.
- A new template version is a new row; existing assessments keep the checklist they were judged
  against.
- Uploading and verifying applicant documents, and any organisation-level review queue, are
  deferred and tracked in `CARAVAN_IMPLEMENTATION_ROADMAP.md`.
