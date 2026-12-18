# Tender location extraction

A tender's location schedule becomes a service contract's confirmed location list in four stages. Uploading returns at
once; the core worker reads the PDFs in the background, and people review, adopt and confirm the result. FS251
certificates are matched against the confirmed list; see [FS251 certificate extraction](fs251-extraction.md).

## Stages and where they live

| Stage               | What happens                                                                                                                   | Code                                                                                                                                                                                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Submit           | The PDFs are stored, and a `queued` job is created together with its enqueue intent.                                           | [TenderManagementPage](../../apps/web-client/src/app/tenderUpload/TenderManagementPage.tsx) → [`tenderContract.submitJob`](../../libs/contract/src/core/tenderContract.ts) → [TenderJobProgressService](../../apps/core-server/src/providers/TenderJobProgressService.ts) |
| 2. Extract          | The core worker runs `tender.extract.v1`: it reads the text layer, parses the schedule and replaces the job's draft locations. | [tenderExtraction job](../../apps/core-server/src/jobs/tenderExtraction.ts) → [extractTender](../../apps/core-server/src/tender/extractTender.ts)                                                                                                                         |
| 3. Review and adopt | People read the drafts, correct and bulk-update them, and adopt a finished job, which replaces the contract's locations.       | [TenderJobProgressService](../../apps/core-server/src/providers/TenderJobProgressService.ts) → [ContractualLocationProvider](../../apps/core-server/src/providers/ContractualLocationProvider.ts)                                                                         |
| 4. Confirm          | Confirming marks the list final so FS251 matching can start. Adopting a job or adding a location clears the confirmation.      | [`contractualLocationContract`](../../libs/contract/src/core/contractualLocationContract.ts) → [ContractualLocationProvider](../../apps/core-server/src/providers/ContractualLocationProvider.ts)                                                                         |

Job states follow saferp: `queued` → `processing` → `done` or `failed`. A failed job stays failed until someone resumes
it. Lists show failed free jobs among the jobs in progress, and failed paid jobs among the finished jobs, where their
outcome and cost are reviewed. The [job inventory](../inventory/job-inventory.md) lists the task and the
[access-control inventory](../inventory/access-control-inventory.md) lists the endpoints and permissions.

## Decisions

- **Shapes follow saferp.** Schemas, contracts and endpoint names match the saferp server's `tenderContract`,
  `JobProgress` and `DraftContractualLocation`, so results can move into the ERP without translation. `resumeJob` and
  `adoptJobDraftLocations` replace saferp's OCR-server synchronization and client-side location upload.
- **Uploads live in MongoDB GridFS** through `UserFile`, so the API and the worker share files without a common disk.
- **Submitting is transactional.** The job record and its outbox record commit together, so no job waits without a run
  and no run starts without a job. See [job development](../development/jobs.md) for delivery guarantees.
- **Several PDFs form one job.** Their pages are read as one sequence in upload order, so a table can continue into the
  next file. Report page numbers count across that sequence; each draft keeps its own file and page.
- **"Use AI" chooses between the PoC workflow and Full AI.** Not ticked, an upload runs the SAIF OCR PoC's tender
  workflow: table templates read the PDF text layer for free, and a table no template fits can be learned by a model
  on request; see [template parsing](#template-parsing) and [PoC template learning](#poc-template-learning). Ticked,
  a model finds and reads every schedule page from its image (`ai`); see [paid AI extraction](#paid-ai-extraction).
- **Only digital PDFs are read by templates.** Templates use the text layer, not OCR. Pages with little text are
  reported as probable scans; Full AI extraction reads them.
- **Drafts carry what adoption needs.** Unlike saferp, a draft's code, name, address and coordinates can be corrected,
  because adoption copies the stored drafts into the contract. The source page and geocoding score stay as extracted.
  Any finished job can be adopted; a review warning does not block it.
- **An adopted location is saferp's record.** Adoption writes saferp's `ContractualLocation`, field for field and in
  its order, and nothing from the tender's reading: the job, source page and warnings stay on the draft until the job
  is deleted. Recipients and teams are saferp contact and team IDs; erp-ocr has no contact or team records yet, so an
  adopted location has none, and the printed emails and team names stay in the draft's raw data. A review warning is
  seen when adopting, so it no longer holds back an FS251 match to the location.
- **Sites hang off contractual locations.** A `Location` is a site under a contractual location, matched by contract
  and contractual code as in saferp. People can add contractual locations and sites by hand. The pages show all of the
  dashboard's columns, but certificates, report copies and service requests are not stored yet, so those columns
  stay empty. Mail recipients are stored as email addresses, and default teams and a site's organization as text,
  where saferp links contact, team and organization records.
- **Re-running is safe.** A run replaces the job's drafts and leaves a `done` job unchanged. Parsing failures are not
  retried automatically, because the same file fails the same way.
- **A re-run is a new job.** Re-running a finished job creates a job on the same files with `rerunOf` set, so the
  earlier drafts stay available for comparison. A re-run takes the current keywords and the contract's templates.
  Deleting a job keeps files that another job still uses.

## Template parsing

`parse` reads the text layer with the SAIF OCR PoC's built-in templates, `health-venue` (2202EM24T) and
`infrastructure-venue` (1144EM23T), which [tableTemplates](../../apps/core-server/src/tender/tableTemplates.ts) holds,
and with the templates a model learned for the contract. Templates fill only `ContractualLocation` fields (see
[Column keywords](#column-keywords)), with department and category also from section headings. Structure numbers and
districts, which saferp keeps on the tender row and the draft rather than the location, come only from Full AI
extraction or review.
[extractTender](../../apps/core-server/src/tender/extractTender.ts) ports the PoC's `runTenderTables`.

- **A header must start its cell.** A cell is a column header only when its text is the header or begins with it. The
  PoC accepted any cell containing the header, so a section heading such as "Hong Kong Region" was taken for the
  `Region` header, the wrong layout was chosen and the page gave no rows.
- **Section headings set department, category and region.** 1144EM23T prints the department above the table
  ("A1. Highways Department") and the category in the item column between rows ("Footbridges"); other tenders print
  region headings between rows. A heading applies to the rows below it and carries onto later pages until the next
  heading of the same kind; a new department clears the category. A row whose region comes from a heading on an
  earlier page says so in a warning. A Region column or an item-number rule takes precedence over a heading.
- **Structure codes keep the PoC pattern.** A Structure column accepts codes starting `H`, `K` or `N` followed by `F`
  or `S`, as the PoC does.
- **Each page is checked.** A page cannot be read reliably when no template fits it, it gives no rows, an item number
  has no venue name, a venue name repeats a structure code (a sign it took another column's text) or item numbers
  skip within the page. Such a page makes the job `action_required` and is listed with its reasons; learning its
  structure or Full AI extraction can read it. A page with no column header and only totals or a summary is reported
  and skipped, not failed.
- **Each section is reported.** A job lists every table section of its schedule pages with how it was read (table,
  not a table, uncertain), the template used and how well each template fitted, as the PoC's "Schema selection and
  next steps" does.
- **Full AI extraction leaves department and category empty,** because its extraction schema does not ask for them.

### Column keywords

People do not see templates. The Templates tab shows one keyword list instead: each keyword is a column header as
printed in tenders and points to a `ContractualLocation` field, the schema of the Contractual locations table, which
follows saferp's. The list has each field a tender can print, in the order of the table's columns from left to right:
Contract Code, Contract Name, Division, Region, Recipients, CC and the two default teams, then the address, which the
table does not show, and nothing else. Template columns and keywords name the field itself (`contractualCode`,
`mailTo`); `TENDER_COLUMN_FIELDS` takes the list from the schema. A field without keywords is still listed: people add
its headers, or learning adds the headers it finds. [TenderKeywordService](../../apps/core-server/src/providers/TenderKeywordService.ts)
holds it and [tenderConfig](../../apps/core-server/src/tender/tenderConfig.ts) the built-in keywords.

- **Printed cells are kept as read.** The draft's raw data keeps the address, Recipients, CC and team cells. A
  printed address fills the first English and Chinese address lines, by script; Recipients and CC keep the valid email
  addresses and warn when a cell has none; team names are kept as printed.
- **Templates take their headers from the keywords.** A template column of a location field matches the keywords of
  that field (`applyKeywords`), so a header added for one column applies to every template. A column that is not read
  has no field (`null`) and keeps its own headers, because "Structure", "Quantity" and "Unit Rate" tell the
  built-in templates apart; it gets no keywords. Column positions, item
  patterns and heading rules stay in the templates, as the PoC's are.
- **The keywords find the schedule pages.** A page is a schedule page when it has a Contract Name keyword or a
  schedule phrase ("location schedule", "list of premises"), a rate phrase ("price list", "quantity", "unit rate"),
  and no excluded phrase ("table of contents"). The phrases are the PoC's discovery keywords that name no location
  field; they stay fixed, so with the built-in keywords discovery is the PoC's.
- **One list for every contract.** Tenders from the same departments print the same headers, so a header learned on
  one contract helps the others. Any logged-in user can change it, as with the rest of the tender page.
- **Changes are stored one by one.** The list is the built-in keywords with each addition and removal stored on its
  own, so a person's edit and a model's addition never overwrite each other. A removed keyword stays removed: a model
  does not add it back.
- **A job keeps its keywords.** The list at submission is saved on the job, with the auto-extract choice.
- **The PoC's other settings are fixed.** Automatic template selection, the score thresholds and the 80-page limit
  are the PoC's defaults; manual selection of one template and template previews are not offered.
- **People can choose the pages.** A finished job's files can be searched again with the current keywords; the
  chosen pages, including pages no keyword finds such as scans, are parsed by a re-run.

## PoC template learning

The SAIF OCR PoC asks a model to describe a table no template fits as a template, rather than to read its rows.
[learnTender](../../apps/core-server/src/tender/learnTender.ts) holds its prompts.

| Action   | Starts from                     | What runs                                                                                                                                                                         |
| -------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `parse`  | Upload without "Use AI", re-run | Templates on keyword-found or chosen pages. Free, unless the upload chose auto-extract.                                                                                           |
| `learn`  | Re-run                          | As `parse`; the discovery model finds schedule pages when no keyword does, and the extraction model classifies each section no template fits and describes a table as a template. |
| `direct` | Re-run                          | As `learn`; the extraction model also reads the rows of a schedule that is not a table.                                                                                           |

- **The text parser reads learned tables.** A learned template is saved as a draft of the contract, checked against
  the section it came from, and used for the rest of that run. A draft that does not fit is kept to be corrected.
- **A model sees an image only of a section with almost no text,** as in the PoC.
- **A learned template that reads rows is kept.** The job approves it for its contract, and its column headers join
  the keyword list under the columns the model named, so the next tender with those headers parses for free. The PoC
  asked a person to approve each draft; people here see keywords, not templates. A learned template that reads
  nothing stays a draft and adds no keywords.
- **Learned templates are checked.** A template must keep exactly one item and one name column, ordered columns that
  do not overlap and simple patterns; a model's template that breaks these fails its page.
- **Learning again does not pay twice.** A re-run reuses the draft already learned for the same files, page and
  section, and the cached model answers.
- **Direct extraction re-reads the job's pages.** The PoC merged a direct run into the earlier report; here a `direct`
  re-run parses the same pages again, which is free for templates and cached learning, and reads the non-table
  sections, so its drafts are complete on their own. As in the PoC, it is refused until a job has classified a page
  as not a table.
- **Auto-extract is chosen at upload and costs money.** "Auto extract (paid)" is off by default, in the upload tab
  as in the API, and can be ticked when the tender models are set; an upload with it learns and reads directly without
  asking, as the PoC's `autoExtract` does. The checkbox says it costs money and the upload asks to confirm. Its models
  are checked before files are stored, so a job never starts without them. A re-run never auto-extracts: Learn and
  Direct are asked for by name.
- **Learned templates are still column positions.** On 100 generated tender formats (16 December 2026), templates
  read none of the 10 tenders with the PoC's labels at other column widths, and marked them clean. A learned template
  fails the same way on a tender with the same headers and other columns; Full AI extraction does not.

## Paid AI extraction

The paid `ai` action ports the PoC's tender workflow and spends OpenRouter funds under the same key, allowed families and
budget checks as [FS251 vision extraction](fs251-extraction.md). Two shared models are chosen on the tender upload page
and stored in runtime settings:

- The **discovery model** finds schedule pages from their text, so a text-only model is enough.
- The **extraction model** reads rows from page images, so it must accept images.

| Action | Starts from                  | What runs                                                                                                 |
| ------ | ---------------------------- | --------------------------------------------------------------------------------------------------------- |
| `ai`   | Upload with "Use AI", re-run | The discovery model finds the schedule pages and the extraction model reads each one from its page image. |

[tenderAi](../../apps/core-server/src/tender/tenderAi.ts) holds the prompts and the full AI flow.
[TenderAiService](../../apps/core-server/src/providers/TenderAiService.ts) reads and checks the model settings, which
also serve `learn`, `direct` and auto-extract.

- **A job keeps its models.** The models are checked when the job is submitted, before files are stored, and saved on
  the job; changing the shared settings later does not change a queued or failed job. A re-run takes the earlier job's
  models, then the shared settings, then the first listed model.
- **A model that gives no answer asks before another is used.** When an extraction step times out or the provider is
  unavailable, the job stops and fails with an offer to use its discovery model instead. Approving the offer queues
  the job again with that model; resuming declines it. A text-only discovery model cannot take page images.
- **A run may take an hour.** A vision model can take minutes per request, so a run has 60 minutes instead of the
  worker's default five. A run past its limit fails and waits to be resumed; it is not retried automatically.
- **Answers are cached.** OpenRouter answers are stored by model, stage, prompt and page images, so resuming or
  re-running on the same files does not pay twice. A job reports how many requests it paid for.
- **Budget failures stop the job.** When funds, pricing or the key fail, the job stops instead of trying more pages,
  and fails with the reason. Other per-page failures become warnings.
- **Model rows are marked.** The review dialog marks rows a model read and can show only rows with warnings.
- **A paid job is one with models:** every `learn`, `direct` and `ai` job, and a `parse` job submitted with
  auto-extract on.

### Full AI extraction reads page images

`ai` sends the extraction model each selected page as an image alone, up to four pages at a time, and uses the PDF
text only to check the answer. The text layer stores columns as separate runs, so a model reading it put names that
wrap onto two lines on the wrong row without a warning; from the image it kept them with their rows. The PoC sends
images only for pages without text.

- **A doubtful page is read once more.** A page that fails, has no rows, or has mostly item numbers the page does not
  print is read again with a reminder, and the reading with more printed item numbers is kept. A page that still
  fails is reported as failed.
- **Names are checked against their row.** A row's text runs from just after the previous item number's line to
  just before the next one's. Name words missing there are reported, which catches misread words and typos the model corrected.
- **Regions come from a Region column or a heading.** On a page without a Region column, a region printed only inside
  the venue names is cleared. Rows without a region take the last heading region of the pages before, so a section
  heading carries onto its continuation pages.
- **Gaps in item numbers are reported,** as for every action, so a page that lost its rows shows up.
- **The contract's current list is never sent to a model.** The `tender:ai` command compares it with the result only
  after extraction; see the [core-server README](../../apps/core-server/README.md).
