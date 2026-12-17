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
progress until someone resumes or deletes it. Deleting a job that is not running removes only the job: its records
and files belong to the contract and stay, so uploading such a file again is a duplicate that finds its records. A vision reply that contradicts itself, such as a certificate on a page classed as
an attachment, does not fail the job: that page keeps its local reading with a "Vision reading rejected" warning. A
failed job logs the error message and stack. The [job inventory](../inventory/job-inventory.md) lists the task and the
[access-control inventory](../inventory/access-control-inventory.md) lists the endpoints and permissions.

## Extraction modes

- **Local** runs only Tesseract. It chooses the page orientation, keeps the page text as reference evidence and, on
  certificate pages, fills the serial, client and premises from the printed form labels.
- **Vision** also sends the upright page to the chosen OpenRouter model. The model is a runtime setting
  (`fs251VisionModel`), chosen on the upload page. A job keeps the model it was submitted with.

## Reading the form

Pages are rendered at about 120 dpi for viewing and the vision model, and at 300 dpi for local OCR. Scanned fax pages
(CCITT, JBIG2, JPEG 2000) need the pdf.js decoders in `pdfjs-dist/wasm`, passed as `wasmUrl`; without them these pages
render blank. Orientation keeps a page upright when its upright reading finds at least as many form labels as the turned
one, so a page of barcodes is not turned by the stripes.

The [form field reader](../../apps/core-server/src/fs251/formFields.ts) finds the printed labels in the Tesseract words
and reads the value beside them:

- the e-form prints values below `Name of Client` and `Address`; the boxed form prints them right of `Name of Client`,
  `Block`, `Name of Building`, `Name of Estate/Village`, `Number and Name of Street/Lot` and `District`;
- the serial is an 11- or 18-digit run beside `Serial Number`, digit groups joined; when the page reading misses it,
  the area around the label is read again on its own;
- low-confidence words, and those in the QR code column at the right edge, are dropped.

A value counts when it passes the proof of concept's checks: serial confidence of at least 70 and a valid length,
client and premises confidence of at least 60 with enough letters. A vision job keeps such a local value and warns when
the model read something else; otherwise it takes the model's value with a "read by the vision model" warning. A serial
that differs from the digits in the file name, or between pages of one file, is flagged for review and never replaced.

## Reading again

Uploading the same file again reads its pages again, so a local job can later be followed by a vision job. A page is
skipped when a person has already decided or corrected its record, or when the record was already read by the same model and
extraction version. A local job also skips a page already read by vision or by the current local extraction version.

## Matching and standing

A record's premises are compared with each contractual name by weighted wording. Structure identifiers and block
numbers that disagree cap a candidate's score. Resolved ALS addresses can reorder close wording matches but never raise
a score. The best five candidates are kept.

A match is accepted automatically only on a confirmed list, with a score of at least 0.985, a lead of at least 0.15
over the next candidate, no conflicts and no blocking warning. Otherwise the record awaits review, or is unmatched when
no candidate scores 0.2 or more.

A record's listed status follows the proof of concept's export rule, in this order:

1. `superseded`: a newer upload with the same file name replaced the record's file.
2. `accepted_manual`, `rejected` or `awaiting_review`: the latest decision approved, rejected or reopened the record,
   unless it is stale.
3. `awaiting_contract_confirmation`: the contract's location list is not confirmed.
4. `awaiting_review`: the latest decision is stale: it was made on an earlier confirmation.
5. Otherwise the match status: `accepted_auto`, `awaiting_review` or `unmatched`.

Only `accepted_manual` and `accepted_auto` records are filed under a contractual location.

## Sites

An accepted record is filed under a site of its contractual location, so the site appears when the contractual
location's row is expanded. The record's `location` names the site. An FS251 has no sublocation of its own: its address
is the sublocation, as in saferp.

- **Fields**: the four saferp shows for a sublocation in its 總覽 (location overview).
  - 地點代碼 (`name`): the contractual location's code and the next number among the sites filed there; the first
    under `A1.1` is `A1.1.1`.
  - 地點名稱 (`address.address1`): the record's whole address. The block and building the vision model splits from
    it do not name the site.
  - 地點名稱（中文） (`address.chiAddress1`): the contractual location's Chinese address.
  - 類別 (`type`): chosen when approving. Each approval carries one; approving without it is refused.
- **類別 suggestion**: the review dialog pre-selects the 類別 the certificate's Part 1 codes suggest
  ([siteType](../../apps/core-server/src/fs251/siteType.ts)). The rule comes from saferp's sublocations, whose
  `inspectionSystemCode` holds these codes, and matches their 類別 for 688 of 724 with usable codes: for example
  19, 24 or 25 (portable extinguishers, sand buckets) suggest FE, and 1, 13, 15, 16, 28 or 30 suggest FS System. Only
  the vision reading has Part 1 rows, so a locally read record has no suggestion. An automatic match is filed only
  with a suggested 類別; otherwise it waits for a person.
- **Same site**: one address and one 類別, as saferp keeps an FE and an FS System sublocation at one venue apart. A
  site of that contractual location and 類別 whose address has a wording similarity of at least 0.85 in both
  directions, with the same numbered terms (floors, block, room and store numbers). Next year's certificate for the
  same store and 類別 shares the site; one that prints another street or adds a store gets its own. A site filed
  before 類別 was asked has none: it is reused for a similar address and takes the chosen 類別.
- **New site**: made as saferp's merge makes it, with the code and 類別 above: the contractual location's code, name,
  Chinese address and position (else the record's resolved address) and annual inspection.

[Fs251RecordProvider](../../apps/core-server/src/providers/Fs251RecordProvider.ts) files the contract's records after
each job, decision, address choice and rematch. A record that is no longer accepted is unfiled, but its site is kept,
as saferp keeps merged locations. Naming and similarity are in [sublocation](../../apps/core-server/src/fs251/sublocation.ts).

## Decisions

- **Records are keyed by contract, file content and page.** Uploading identical content again reuses its records. A
  duplicate of a file's current version is read again; a duplicate of an earlier version is skipped.
- **People correct what the scan read.** After a scan, the review dialog edits a record's serial number, client and
  address (saferp's `serialNumber`, `clientName` and `address`). Each correction keeps the scanned value, who changed
  it and when; the warnings about that field are dropped, and a changed address is matched again. An accepted or
  rejected record is reopened first, so a filed site never changes its address silently.
- **The company is not the signatory.** saferp's `companyName` is the registered contractor. Contractors often write
  the authorized signatory's name in the form's contractor box, so a contractor name that repeats the signatory is not
  taken as the company. The signatory is shown on its own, and the company name is corrected like the scanned fields.
- **Decisions are tied to a confirmation.** Each decision stores the contract's `locationsConfirmedAt`. Confirming the
  list again makes decisions made on an earlier confirmation stale, so those records need review again. This replaces
  the proof of concept's contract revision number. A person can decide before the list is ever confirmed: suggestions
  wait for the confirmation, but any contractual location can be approved, and such a decision stays after it.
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
