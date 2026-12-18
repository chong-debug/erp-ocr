# Porting to saferp

erp-ocr's OCR work will move into saferp (`saferp-server`). This note lists every place erp-ocr's stored data, endpoints
or processes differ from saferp's, so the port can be planned from one list. Anything not listed here matches saferp.

## Keeping this note current

- Compare a record, contract or endpoint with saferp-server's `src/shared/schemas` and `src/shared/contracts` before
  adding or changing it, and compare the stored documents of the matching saferp collection.
- Use saferp's collection names, field names and types. Put erp-ocr-only data in optional fields of saferp's shape.
- Record any difference you add, keep or remove here in the same change, with what the port must do about it.

## Collections

erp-ocr stores these records under saferp's collection names: `attachment`, `certificate`, `contractualLocation`,
`draftContractualLocation`, `fs251JobProgress`, `location`, `serviceContract`, `tenderJobProgress` and `userFile`
(with its `userFile.bucket` GridFS bucket). Migration `0005-2026-12-18` renamed the earlier plural names.

| erp-ocr collection                                                                     | saferp                                                                                                                                  | Port                                                                          |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `users`                                                                                | `user`, a different shape: saferp holds teams, access and its auth server's user name; erp-ocr holds the auth issuer, subject and roles | Decide how erp-ocr's sign-in maps to saferp users before porting              |
| `fs251Records`                                                                         | `draftFs251Location` and `fs251Location`, with rows in `annualMaintenance` under the OCR's field names                                  | Map each record to saferp's draft, or port `fs251Records` as a new collection |
| `openRouterCharges`, `openRouterBudgetLocks`, `openRouterResponses`, `runtimeSettings` | none                                                                                                                                    | Port with tender AI                                                           |
| `tenderKeywords`, `tenderTableTemplates`                                               | none                                                                                                                                    | Port with tender extraction                                                   |
| `auditEvents`, `authorizationAuditEvents`                                              | `auditLog`, a different shape                                                                                                           | Template audit; map to `auditLog` or keep separate                            |

## Fields

| Collection                 | erp-ocr adds                                                                                                                                       | erp-ocr lacks                                                                     | Port                                                                                                              |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `serviceContract`          | `locationsConfirmedAt`                                                                                                                             | saferp's contract terms, organization, rate book, contractor and quotation fields | Add `locationsConfirmedAt` as optional                                                                            |
| `userFile`                 | `contentType`, `size`, `sha256`, `uploadedBy`                                                                                                      | `groupId`                                                                         | Add the four as optional; set `groupId`                                                                           |
| `draftContractualLocation` | `mailTo`, `mailCc`, `sourceFile`, `warnings`                                                                                                       | `serviceReport`                                                                   | Add the four as optional                                                                                          |
| `fs251JobProgress`         | `contractId`, `files`, `recordCount`, `submittedBy`, `mode`, `visionModel`, timestamps                                                             | —                                                                                 | Add as optional                                                                                                   |
| `tenderJobProgress`        | `contractId`, `files`, `action`, `config`, `models`, `modelFallback`, `selectedPages`, `rerunOf`, `result`, `adoptedAt`, `submittedBy`, timestamps | —                                                                                 | Add as optional                                                                                                   |
| `certificate`              | —                                                                                                                                                  | —                                                                                 | Same shape. erp-ocr fills `installationWorks` and `defects` from OCR; saferp's merge fills only `inspectionItems` |
| `attachment`               | —                                                                                                                                                  | —                                                                                 | Same shape. A certificate filed from an FS251 upload has its FS251 record's `_id`                                 |

## Endpoints and processes

- `POST /certificates/-/read` reads an FS251 with tesseract for the 新增 FS251 dialog; saferp has no such endpoint.
  It runs OCR in the API server, where saferp runs none.
- `POST /certificates` takes `updateLocationFs251Deadline` as the text `true` or `false`, has no `groupId` in its
  route and stores no signature images. `issueBy` and `signedBy` stay null: erp-ocr has no organizations or contacts.
- `GET /locations/:id/certificates` adds `page` and `endPage` to each attachment, from its FS251 record.
- FS251 filing stores certificates as saferp's `mergeFs251WithContractualLocation` does, and also updates or removes
  them when a record is read again or unfiled.
