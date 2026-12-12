# Application workspace

Milestone 8. An application is the applicant's own record of pursuing one published opportunity:
a checklist built from the record, preparation notes, private documents, a deadline and a status
they maintain themselves.

The governing rule: **CARAVAN never submits an application.** There is no provider API, no email
gateway to a funder and no "apply for me" button. Every status beyond preparation is a record of
something the applicant did outside CARAVAN, and the interface says so wherever it is shown.

## Scopes and permissions

An application belongs to exactly one scope: a person (`applicant_user_id`) or an organisation
(`organisation_id`), never both. `scope` is derived, not stored twice.

| Action           | Rule                                                                                                          |
| ---------------- | ------------------------------------------------------------------------------------------------------------- |
| Create           | Own profile must exist; organisation scope needs `org.applications.manage` and a profile on that organisation |
| Read             | Owner, or an active member holding `org.applications.read` (which includes `reviewer`)                        |
| Update, delete   | Owner, or an active member holding `org.applications.manage`                                                  |
| Upload, download | Same rule as read, and the document must belong to the application                                            |

`findAccessibleApplication(db, actor, id)` is the only entry point for reading one application. It
re-reads memberships from the database on every call, so a stale session cannot outlive a removed
membership, and an identifier from the client that names someone else's record resolves to `null`
(rendered as a 404) rather than an error that confirms the record exists.

A plain organisation `member` cannot see applications: preparing funding submissions is a managed
activity, not something every member inherits. A `reviewer` can read applications and their
documents but not change them; per-application reviewer assignment and the reviewer workflow arrive
with milestone 9.

## Status

Two groups, kept apart on purpose:

- **Internal preparation** — `draft` (Interested), `preparing`, `ready_for_review`.
- **Recorded outcome** — `submitted`, `under_review`, `shortlisted`, `awarded`, `rejected`.
- **Inactive** — `withdrawn`, `archived`.

`planStatusChange` is a pure function: it decides whether a transition is allowed and which columns
it writes. The service applies the plan; the interface renders from the same rules.

Recording a submission requires the applicant's own evidence — the date they submitted and the
reference the provider gave them. Without it the change is refused with `evidence_required` and the
message explains that CARAVAN does not submit applications. `submitted_at` is the date the applicant
supplies, never the moment the row was written.

`allowedNextStatuses` lists every structurally reachable status, including `submitted`. The evidence
rule is enforced in `planStatusChange`, not by hiding the option: the form is where the applicant
supplies the evidence, so hiding it would make a real submission impossible to record.

Archiving sets `archived_at` and frees the one-active-application slot for that opportunity. An
archived application cannot change status; the applicant starts a new one.

## Checklist

Items come from three sources, and each item states which:

| Source                    | Meaning                                                                       |
| ------------------------- | ----------------------------------------------------------------------------- |
| `opportunity_requirement` | Taken from the record as published. CARAVAN did not add, remove or reword it. |
| `applicant_task`          | Created by the applicant. Not a requirement of the provider.                  |
| `caravan_suggestion`      | Suggested by CARAVAN. Not a requirement and does not affect eligibility.      |

`buildChecklistDrafts` turns `eligibility_requirements` into drafts in the record's own order and
skips exclusions — "not open to for-profit entities" is a rule about who must not apply, not a task.

Each item stores a `source_fingerprint` derived from the requirement's kind, label, description and
structured data. When the record is later edited, `detectRequirementDrift` reports, next to the item,
whether the requirement was removed or reworded. The applicant's item and any response they wrote are
kept unchanged; nothing is silently deleted or rewritten.

`missingRequirements` reports requirements added to the record after the application started, with an
explicit action to add them. Adding is a decision the applicant makes, not a background sync.

Progress counts done items and mandatory gaps. An empty checklist is 0%, never "complete".

## Deadlines

`deadlineLabel` renders the provider's own closing date in the provider's timezone, with the
abbreviation and zone name. `remainingLabel` describes what is left in whole units ("3 days left",
"Closed 4 days ago") and never invents precision. A record with no closing date says so.

## Documents

Uploads are validated by content, not by what the browser claims:

1. Size limit of 25 MiB (server action body limit is 26 MB to leave room for the multipart envelope).
2. Extension must be in `ALLOWED_UPLOADS`: pdf, png, jpeg, docx, xlsx, pptx, txt.
3. The declared MIME type must match the extension; `application/octet-stream` counts as "not
   declared".
4. The first bytes must match the extension's signature (PDF, PNG, JPEG, ZIP container for OOXML,
   or valid UTF-8 text for `.txt`).

Anything else is refused before a row or a file is written. HTML, SVG and JavaScript are not accepted
because a browser would execute them if the storage boundary were ever misconfigured.

Storage:

- Bytes live under `DOCUMENT_STORAGE_DIR` (default `.storage/documents`), outside `public/`.
  `getStorageRoot` throws if the configured directory is inside the public web root.
- The stored key is generated from the scope and a random UUID, never from the user's filename, so a
  filename cannot influence a path. `isValidStorageKey` rejects traversal, absolute paths and
  free-form names.
- Downloads are streamed through `/api/documents/[id]/download` after the same access check as the
  page. The route sets `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff` and
  `Cache-Control: private, no-store`.
- Deleting a document removes the row and the bytes. Deleting an application removes its documents
  and their bytes.
- A new version links to the file it supersedes; the previous version stays readable.

**Not implemented, and stated in the interface:** no malware scanner is configured, so uploads are
stored unscanned. Do not describe them as scanned until a scanner exists and runs on every upload.

Local disk is single-instance storage. `describeStorage()` reports `kind: 'local_disk'` and
`sharedAcrossInstances: false`; a multi-instance deployment needs an object store behind the same
`src/server/storage/files.ts` interface before uploads are relied on.

## AURIELA in the workspace

`ApplicationContext` carries only the applicant's own preparation state: status, deadline, progress,
checklist titles with their source, saved responses, their notes, and whether a submission is
recorded. It never carries another applicant's data, provider contacts or the eligibility verdict.

The prompt block is framed as data and tells the model it cannot mark items complete, change the
status, or claim a submission was received. Drafts AURIELA produces are stored as `ai_draft` and must
be edited and saved by the applicant; they are never written into a response field automatically.

## Notifications

`notifications` exists as a table with a per-user read state, because deadline reminders need
somewhere to land. No scheduler, email digest or push channel is wired to it in this milestone; the
workspace shows deadlines in the interface and nothing is sent.

## Known limits

- No submission integration with any provider, and none is planned for CARAVAN itself.
- No malware scanning.
- No scheduled reminders.
- No reviewer workflow on an application yet (milestone 9).
- Organisation applications are visible to holders of `org.applications.read`; there is no
  per-application reviewer assignment or review decision yet.
