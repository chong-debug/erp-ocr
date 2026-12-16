# FS251 certificate extraction

People upload scanned FS251 certificates for a service contract. Each page becomes a record with its serial number,
client and premises, and the record is matched against the contract's confirmed contractual locations. Uploading
returns at once. The core worker reads the pages in the background, and people then review the matches. The feature was
ported from the SAIF OCR proof of concept and replaces it; nothing is read from or sent to the proof of concept.

## Stages and where they live

| Stage     | What happens                                                                                                                                      | Code                                                                                                                                                                                                                                                               |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1. Submit | Files are stored, and a `queued` job is created with its enqueue intent. A file the contract already has is not stored again.                     | [Fs251ManagementPage](../../apps/web-client/src/app/fs251Upload/Fs251ManagementPage.tsx) → [`fs251Contract.submitJob`](../../libs/contract/src/core/fs251Contract.ts) → [Fs251JobProgressService](../../apps/core-server/src/providers/Fs251JobProgressService.ts) |
| 2. Read   | The worker runs `fs251.extract.v1`. It renders each page, makes it upright, reads it with local OCR and, for vision jobs, calls the vision model. | [fs251Extraction job](../../apps/core-server/src/jobs/fs251Extraction.ts) → [references](../../apps/core-server/src/fs251/references.ts), [vision](../../apps/core-server/src/fs251/vision.ts)                                                                     |
| 3. Locate | Vision jobs look the premises up in the Hong Kong Address Lookup Service (ALS).                                                                   | [als](../../apps/core-server/src/fs251/als.ts)                                                                                                                                                                                                                     |
| 4. Match  | Each record is ranked against the contract's contractual locations. It is matched again when the list is confirmed or a location is updated.      | [matching](../../apps/core-server/src/fs251/matching.ts) → [Fs251RecordProvider](../../apps/core-server/src/providers/Fs251RecordProvider.ts)                                                                                                                      |
| 5. Review | People approve a candidate or another location, reject the match or reopen it, choose among ambiguous addresses, and download the audit export.   | [components](../../apps/web-client/src/app/fs251Upload/components.tsx) → [Fs251RecordProvider](../../apps/core-server/src/providers/Fs251RecordProvider.ts)                                                                                                        |

Job states follow the tender jobs: `queued` → `processing` → `done` or `failed`. A failed job stays among the jobs in
progress until someone resumes it. The [job inventory](../inventory/job-inventory.md) lists the task and the
[access-control inventory](../inventory/access-control-inventory.md) lists the endpoints and permissions.

## Extraction modes

- **Local** runs only Tesseract. It chooses the page orientation and keeps the page text and the fields it finds by
  pattern as reference evidence. It does not fill the serial, client or premises, so these records wait for vision.
- **Vision** also sends the upright page to the chosen OpenRouter model. The model fills the serial, client and
  premises; confident local OCR of the labelled regions is preferred for those fields. The model is a runtime setting
  (`fs251VisionModel`), chosen on the upload page. A job keeps the model it was submitted with.

Uploading the same file again reads its pages again, so a local job can later be followed by a vision job. A page is
skipped when a person has already decided its record, when a local job finds an existing record, or when the record
was already read by the same model and extraction version.

## Matching and standing

A record's premises are compared with each contractual name by weighted wording. Structure identifiers and block
numbers that disagree cap a candidate's score. Resolved ALS addresses can reorder close wording matches but never raise
a score. The best five candidates are kept.

A match is accepted automatically only on a confirmed list, with a score of at least 0.985, a lead of at least 0.15
over the next candidate, no conflicts and no blocking warning. Otherwise the record awaits review, or is unmatched when
no candidate scores 0.2 or more.

A record's listed status follows the proof of concept's export rule, in this order:

1. `superseded`: a newer upload with the same file name replaced the record's file.
2. `awaiting_contract_confirmation`: the contract's location list is not confirmed.
3. `awaiting_review`: the latest decision was made on an earlier confirmation, or reopened the record.
4. `accepted_manual` or `rejected`: the latest decision approved or rejected the match.
5. Otherwise the match status: `accepted_auto`, `awaiting_review` or `unmatched`.

Only `accepted_manual` and `accepted_auto` records are filed under a contractual location.

## Decisions

- **Records are keyed by contract, file content and page.** Uploading identical content again reuses its records. A
  duplicate of a file's current version is read again; a duplicate of an earlier version is skipped.
- **Decisions are tied to a confirmation.** Each decision stores the contract's `locationsConfirmedAt`. Confirming the
  list again makes earlier decisions stale, so those records need review again. This replaces the proof of concept's
  contract revision number.
- **Paid calls are capped before they are made.** Before each vision call, the OpenRouter service reserves the
  request's upper-bound cost in a transaction, and refuses when the key's remaining funds minus unsettled reservations
  cannot cover it. The reservation is settled with the cost the provider reports. After an overrun, paid calls stop
  until someone investigates. A job stops calling the model after three consecutive failures.
- **Only DeepSeek and Qwen models with image input and structured output are offered.** `openRouter.allowedFamilies`
  sets the families.
- **Geography never establishes coverage.** An address is resolved automatically only for a single exact building
  match; otherwise people choose among the candidates.

Not ported from the proof of concept: corrections of a record's premises or client, re-running vision on a single
record, and handover aliases for locations.

## Configuration

Set `OPENROUTER_API_KEY` for core-server, in its environment or its `.env` file, to enable vision; without it only
local OCR runs. Tesseract language data (`eng`, `chi_tra`) is read from `fs251.ocrDataPath`, by default `tesseract`
under `APP_VOLUMES_DIR`. Missing files are downloaded on first use, so an offline host must have them in place. See the
[core-server README](../../apps/core-server/README.md#fs251-and-tender-extraction) for the settings.
