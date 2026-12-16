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
- **Only digital PDFs are read for free.** The free `parse` action uses the PDF text layer with built-in table
  templates, not OCR. Pages with little text are reported as probable scans and are not parsed. A tender no built-in
  template fits, or a scan, needs Full AI extraction (`ai`).
- **Paid steps follow the SAIF OCR PoC.** A job's `action` says how it reads its PDFs; see
  [paid AI extraction](#paid-ai-extraction).
- **Drafts carry what adoption needs.** Unlike saferp, a draft's code, name, address and coordinates can be corrected,
  because adoption copies the stored drafts into the contract. The source page and geocoding score stay as extracted.
  Any finished job can be adopted; a review warning does not block it.
- **Sites hang off contractual locations.** A `Location` is a site under a contractual location, matched by contract
  and contractual code as in saferp. People can add contractual locations and sites by hand. The pages show all of the
  dashboard's columns, but teams, certificates, report copies and service requests are not stored yet, so those
  columns stay empty. Mail recipients are stored as email addresses and a site's organization as text, where saferp
  links contact and organization records.
- **Re-running is safe.** A run replaces the job's drafts and leaves a `done` job unchanged. Parsing failures are not
  retried automatically, because the same file fails the same way.

## Paid AI extraction

The paid `ai` action ports the PoC's tender workflow and spends OpenRouter funds under the same key, allowed families and
budget checks as [FS251 vision extraction](fs251-extraction.md). Two shared models are chosen on the tender upload page
and stored in runtime settings:

- The **discovery model** finds schedule pages from their text, so a text-only model is enough.
- The **extraction model** reads rows from page images, so it must accept images.

| Action  | Starts from                  | What runs                                                                                                 |
| ------- | ---------------------------- | --------------------------------------------------------------------------------------------------------- |
| `parse` | Upload                       | Free: built-in templates on keyword-found pages.                                                          |
| `ai`    | Upload with "Use AI", re-run | The discovery model finds the schedule pages and the extraction model reads each one from its page image. |

[tenderAi](../../apps/core-server/src/tender/tenderAi.ts) holds the prompts and the full AI flow;
[extractTender](../../apps/core-server/src/tender/extractTender.ts) runs `parse`.

- **No structures are learned.** The PoC's `learn` and `direct` actions and its template registry are not ported:
  `learn` taught a model's column layout to the text parser, which misread rows where the PDF text stores columns as
  separate runs, and reading the page image is more accurate. Only the built-in templates parse for free.
  [TenderAiService](../../apps/core-server/src/providers/TenderAiService.ts) reads and checks the model settings.

- **A paid run is a new job.** Re-running a finished job creates a job on the same files with `rerunOf` set, so the
  earlier drafts stay available for comparison. Deleting a job keeps files that another job still uses.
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
