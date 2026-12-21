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

## Part 1–3 rows

Every page's Part 1–3 tables are read with tesseract ([localOcr](../../apps/core-server/src/fs251/localOcr.ts)
`certificate`: the ruled grid is found and each cell read on its own) and stored on the page's record in saferp's
`Certificate` fields: `inspectionItems`, `installationWorks` and `defects`. Codes are numbers and dates are read day
first; a cell read unsurely is a warning on the record. Every page is read, not only pages recognised as forms,
because rows run onto later pages and OCR can garble the printed titles.

These rows are what 地點詳情 shows for a filed certificate, and what the site's FS251 expiry date, its 檢查系統編號
and the 類別 suggestion come from ([recordRows](../../apps/core-server/src/fs251/recordRows.ts)). A record without
stored rows falls back to the rows a vision job read.

## Reading again

Uploading the same file again reads its pages again, so a local job can later be followed by a vision job. A page is
skipped when a person has already decided or corrected its record, or when the record was already read by the same model and
extraction version. A local job also skips a page already read by vision or by the current local extraction version. A skipped page whose
record has no Part 1–3 rows still gets the rows just read, without changing anything else, so re-uploading a file adds
rows to certificates already reviewed.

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
is the sublocation, as in saferp. A site is a saferp `Location` field for field (`libs/schema` `Location`); fields for
records erp-ocr does not have (organization, contacts, teams) are null.

- **Fields**: the ones saferp shows for a sublocation in its 總覽 (location overview).
  - 地點代碼 (`name`): the contractual location's code and the next number among the sites filed there; the first
    under `A1.1` is `A1.1.1`.
  - 地點名稱, 樓層, 子位置 (`address.address1`–`address3`): the building, the floor and the room or store, as saferp's
    sublocations hold them; no street or district. Split from the printed premises by text rules
    ([siteFields](../../apps/core-server/src/fs251/siteFields.ts) `siteAddressLines`), because the vision model's
    address parts are not reliable (it has returned a building as the block and a store as the street):
    1. Parts at commas, slashes and dashes; form box labels read by local OCR removed.
    2. The street or lot and what follows, and trailing territory and district (the district and estate the model
       read, when it ran) dropped.
    3. The floor (`1/F`, `G/F`, `B/F-2/F`, `Ground Floor`) taken out as 樓層.
    4. The building: the run of parts sharing more than half their words with the contractual location's name;
       parts before it (an owner) are dropped, parts after it are 子位置. Without such a part, the first part.
    5. With neither floor nor room, 樓層 is saferp's `Whole Building`.
  - 地點名稱（中文） (`address.chiAddress1`): the contractual location's Chinese address, else the Chinese address of
    the ALS address chosen for the record.
  - 類別 (`type`): chosen when approving. Each approval carries one; approving without it is refused.
- **類別 suggestion**: the review dialog pre-selects the 類別 the certificate's Part 1 codes suggest
  ([siteType](../../apps/core-server/src/fs251/siteType.ts)). The rule comes from saferp's sublocations, whose
  `inspectionSystemCode` holds these codes, and matches their 類別 for 688 of 724 with usable codes: for example
  19, 24 or 25 (portable extinguishers, sand buckets) suggest FE, and 1, 13, 15, 16, 28 or 30 suggest FS System. The
  codes come from the record's Part 1 rows (see [Part 1–3 rows](#part-13-rows)). An automatic match is filed only
  with a suggested 類別; otherwise it waits for a person.
- **Same site**: one address and one 類別, as saferp keeps an FE and an FS System sublocation at one venue apart. A
  site of that contractual location and 類別 whose three address lines together have a wording similarity of at
  least 0.85 in both directions with the record's, with the same numbered terms (floors, block, room and store
  numbers). Next year's certificate for the same store and 類別 shares the site, and so does one printing another
  street for the same building; one that adds a store gets its own. A site filed earlier with the whole premises on
  line 1 is still the record's site. A site filed before 類別 was asked has none: it is reused for a similar
  address and takes the chosen 類別.
- **New site**: made as saferp's merge makes it, with the code, lines and 類別 above: group `testGroupId`, the
  contractual location's code, name, Chinese address and position (else the record's resolved address), empty lists
  and annual inspection.
- **Overview fields**: after each filing, every site is given what it lacks from its filed records and contractual
  location ([siteFields](../../apps/core-server/src/fs251/siteFields.ts)). Values a person entered are kept. saferp's
  merge fills none of these, so they are erp-ocr additions.
  - Contractual name, region, division (the contractual location's department; saferp labels both 部門), Chinese
    address, position and the default inspection and emergency call teams: inherited from the contractual location
    when the site has none ([inheritLocation](../../apps/core-server/src/providers/inheritLocation.ts)). The Chinese
    address and position then fall back to the ALS address chosen for the record. They are stored on the site when
    it is created, at each filing, when its contractual location is saved and when a tender's locations are
    adopted; migration `0004-2026-12-17` stored them on existing sites. Lists of sites (`GET /locations` and the
    contractual location groups) also show them for a site stored without them.
  - Address lines: a site whose line 1 is still the whole premises earlier filing wrote is rewritten into saferp's
    lines.
  - 檢查系統編號 (`inspectionSystemCode`): the Part 1 codes of its certificates, where saferp keeps them.
  - FS251 expiry date (`fs251DeadlineAt`): by saferp's certificate rule, one year less a day after the earliest Part 1
    completion date, read day first. The site takes its newest certificate's date.
- **Certificates**: each filed record with a serial number is stored as saferp's `mergeFs251WithContractualLocation`
  stores it: an `attachment` of type `certificate` linked to the site (code: the serial; revision: one more than the
  site's latest) and a `certificate` with the record's Part 1–3 rows, issued on the earliest Part 1 completion date
  and expiring a year less a day later. The attachment's `_id` is the record's, so each filing run keeps them in step
  with the record and removes them when it is unfiled. A record without a serial files its site but stores no
  certificate, as in saferp; a serial already coding another attachment of the group is not stored and is warned on
  the record. The site list, its certificates column and the 地點詳情 FS251 tab read only these records.

[Fs251RecordProvider](../../apps/core-server/src/providers/Fs251RecordProvider.ts) files the contract's records after
each job, decision, address choice and rematch. A record that is no longer accepted is unfiled, but its site is kept,
as saferp keeps merged locations. Naming and similarity are in [sublocation](../../apps/core-server/src/fs251/sublocation.ts).

## Adding a certificate by hand

A site's FS251 tab (地點詳情) has saferp's 新增 FS251 dialog. It adds one certificate with its file, as saferp's
`createCertificate` does, without a job or a record.

- **Reading**: choosing the file sends it to `POST /certificates/-/read`, which reads it with tesseract only, no
  AI model, while the dialog waits ([certificateReading](../../apps/core-server/src/fs251/certificateReading.ts)).
  Every page is read, up to `FS251_MAX_FILE_PAGES`, about 30–70 seconds each: a form's rows can run onto later
  pages, and a scan's printed titles can be too garbled to pick out the form pages first. Each page's Part 1–3
  tables are read and their rows joined in page order. The serial is the first read confidently by its label; the
  contractor and signing block are the first read. The issue date is the earliest Part 1 completion date. What is
  missing or read unsurely is a warning naming its page. The reading only fills the form: a person checks the code
  and dates before saving. This endpoint is erp-ocr only.
- **Saving**: `POST /certificates` stores the file and, in one transaction, saferp's `attachment` record (type
  `certificate`, linked to the site, code unique in the group, revision one more than the site's latest) and its
  `certificate` record. Without an expiry date it is a year less a day after the issue date. With "also update the
  location's FS251 expiry date" ticked, the site takes that date.
- **Listing**: the site's attachments and FS251 tab list added and filed certificates together, oldest first. An
  added certificate is its whole file, so its `page` is null.
- **Not carried over**: saferp's issuing organization, signatory contact and signature image; erp-ocr has none of
  these records, so the dialog shows the printed contractor and signatory and stores null.

## Decisions

- **Records are keyed by contract, file content and page.** Uploading identical content again reuses its records. A
  duplicate of a file's current version is read again; a duplicate of an earlier version is skipped.
- **People correct what the scan read.** After a scan, the review dialog edits a record's serial number, client and
  address (saferp's `serialNumber`, `clientName` and `address`). Each correction keeps the scanned value, who changed
  it and when; the warnings about that field are dropped, and a changed address is matched again. An accepted or
  rejected record is reopened first, so a filed site never changes its address silently.
- **People correct the Part 1–3 rows.** The review dialog's 檢查項目 card edits, adds and removes rows. The rows decide
  neither the match nor the filing, so they can be corrected in any standing; a filed record's stored certificate,
  and its site's expiry date and 檢查系統編號, follow. The correction keeps the earlier rows, and reading the page
  again never replaces corrected rows.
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
