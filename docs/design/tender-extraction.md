# Tender location extraction

A tender's location schedule becomes a service contract's confirmed location list in four stages. Uploading returns at
once; the core worker reads the PDFs in the background, and people review, adopt and confirm the result. FS251
certificate extraction is matched against the confirmed list and is not covered here; it still runs on the SAIF OCR
proof of concept.

## Stages and where they live

| Stage               | What happens                                                                                                                   | Code                                                                                                                                                                                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Submit           | The PDFs are stored, and a `queued` job is created together with its enqueue intent.                                           | [TenderManagementPage](../../apps/web-client/src/app/tenderUpload/TenderManagementPage.tsx) → [`tenderContract.submitJob`](../../libs/contract/src/core/tenderContract.ts) → [TenderJobProgressService](../../apps/core-server/src/providers/TenderJobProgressService.ts) |
| 2. Extract          | The core worker runs `tender.extract.v1`: it reads the text layer, parses the schedule and replaces the job's draft locations. | [tenderExtraction job](../../apps/core-server/src/jobs/tenderExtraction.ts) → [extractTender](../../apps/core-server/src/tender/extractTender.ts)                                                                                                                         |
| 3. Review and adopt | People read the drafts, correct and bulk-update them, and adopt a finished job, which replaces the contract's locations.       | [TenderJobProgressService](../../apps/core-server/src/providers/TenderJobProgressService.ts) → [ContractualLocationProvider](../../apps/core-server/src/providers/ContractualLocationProvider.ts)                                                                         |
| 4. Confirm          | Confirming marks the list final so FS251 matching can start. Adopting a job or adding a location clears the confirmation.      | [`contractualLocationContract`](../../libs/contract/src/core/contractualLocationContract.ts) → [ContractualLocationProvider](../../apps/core-server/src/providers/ContractualLocationProvider.ts)                                                                         |

Job states follow saferp: `queued` → `processing` → `done` or `failed`. A failed job stays failed until someone resumes
it; lists show it among the jobs in progress. The [job inventory](../inventory/job-inventory.md) lists the task and the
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
- **Only digital PDFs are read.** Extraction uses the PDF text layer with built-in table templates, not OCR. Pages with
  little text are reported as probable scans and are not parsed.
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
