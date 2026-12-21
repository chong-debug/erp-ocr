import { objectId } from '@jig-software/zod-bson';
import { z } from 'zod';

import { DefectItem, InspectionItem, InstallationWorkItem } from './Certificate';
import { Fs251VisionResponse } from './Fs251VisionResponse';
import { LocationType } from './Location';

const QuarterTurn = z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]);

/** The rotation that makes a scanned page upright, chosen from OCR probes at each quarter turn. */
export const PageOrientation = z.object({
  correction: QuarterTurn,
  uncertain: z.boolean(),
  probes: z.array(z.object({ rotation: QuarterTurn, confidence: z.number(), score: z.number() })),
});
export type PageOrientation = z.infer<typeof PageOrientation>;

/** A region of the upright page as fractions of its width and height: x, y, width, height. */
const Region = z.tuple([z.number(), z.number(), z.number(), z.number()]);

/** Serial, client and premises read by local OCR from the regions next to their printed labels. */
export const Fs251CriticalOcr = z.object({
  premises: z.string(),
  serial: z.string().nullable(),
  client: z.string(),
  building: z.string(),
  addressText: z.string(),
  layout: z.enum(['structured', 'free_text', 'unknown']),
  serialConfidence: z.number().nullable(),
  clientConfidence: z.number().nullable(),
  premisesConfidence: z.number().nullable(),
  method: z.string(),
  regions: z.object({
    serial: Region,
    client: Region,
    building: Region.optional(),
    addressText: Region.optional(),
  }),
});
export type Fs251CriticalOcr = z.infer<typeof Fs251CriticalOcr>;

/** Fields found by pattern in the page's reference text; kept for review, never copied into the record. */
export const Fs251ReferenceFields = z.object({
  premises: z.string(),
  client: z.string(),
  serial: z.string().nullable(),
  statedContract: z.string().nullable(),
});
export type Fs251ReferenceFields = z.infer<typeof Fs251ReferenceFields>;

/** One address suggested by the Hong Kong Address Lookup Service (ALS). */
export const GeoCandidate = z.object({
  id: z.string(),
  geoAddress: z.string().nullable(),
  label: z.string(),
  english: z.string(),
  chinese: z.string(),
  buildingNames: z.array(z.string()),
  latitude: z.number(),
  longitude: z.number(),
  providerScore: z.number().nullable(),
});
export type GeoCandidate = z.infer<typeof GeoCandidate>;

/**
 * One ALS lookup for the record's premises, with the provider's raw answer. A lookup is `resolved` only when one
 * candidate is selected, automatically for a single exact building match or by a person. Geography never establishes
 * contract coverage; it only reorders close wording matches.
 */
export const GeoEvidence = z.object({
  id: z.string(),
  sourceText: z.string(),
  query: z.string(),
  provider: z.literal('Hong Kong ALS'),
  status: z.enum(['resolved', 'ambiguous', 'unresolved', 'failed']),
  /** Only the latest lookups for the current premises are active. */
  active: z.boolean(),
  selectedId: z.string().nullable(),
  selection: z.enum(['automatic', 'manual']).nullable(),
  selectedAt: z.date().nullish(),
  candidates: z.array(GeoCandidate),
  // Kept as received; `unknown` because the repository's nested-key types cannot walk a recursive JSON type.
  raw: z.unknown(),
  retrievedAt: z.date(),
  error: z.string().nullish(),
});
export type GeoEvidence = z.infer<typeof GeoEvidence>;

/** A contractual location the record may belong to, with the evidence for and against it. */
export const Fs251Candidate = z.object({
  contractualLocation: objectId(),
  contractualCode: z.string(),
  contractualName: z.string(),
  score: z.number(),
  wordingScore: z.number(),
  geography: z.object({ sameAddress: z.boolean(), distanceMeters: z.number() }).nullable(),
  reasons: z.array(z.string()),
  conflicts: z.array(z.string()),
});
export type Fs251Candidate = z.infer<typeof Fs251Candidate>;

/** The best five candidates; a match is accepted automatically only on a confirmed list. */
export const Fs251Match = z.object({
  status: z.enum(['accepted_auto', 'awaiting_review', 'unmatched']),
  candidates: z.array(Fs251Candidate),
  acceptedLocationId: objectId().nullable(),
});
export type Fs251Match = z.infer<typeof Fs251Match>;

export const Fs251DecisionAction = z.enum(['approve', 'reject', 'reopen']);
export type Fs251DecisionAction = z.infer<typeof Fs251DecisionAction>;

/**
 * A person's review of a record's match. It holds for the confirmed list it was made on: once the contract's
 * locations are confirmed again, the decision is stale and the record needs review again.
 */
export const Fs251Decision = z.object({
  action: Fs251DecisionAction,
  contractualLocation: objectId().nullable(),
  note: z.string().max(2000),
  decidedBy: objectId(),
  decidedAt: z.date(),
  /** The confirmation of the location list the decision was made under; null before the list was ever confirmed. */
  locationsConfirmedAt: z.date().nullable(),
  /** An approval's 類別, the `type` of the sublocation it files; absent on decisions made before it was asked. */
  type: LocationType.nullable().optional(),
});
export type Fs251Decision = z.infer<typeof Fs251Decision>;

/** The scanned fields a person can correct: saferp `Fs251Location.serialNumber`, `clientName` and `address`. */
/** A scanned field a person corrected; `parts` is the Part 1–3 rows, kept as EJSON text in the correction. */
export const Fs251CorrectedField = z.enum(['serial', 'client', 'premises', 'companyName', 'parts']);
export type Fs251CorrectedField = z.infer<typeof Fs251CorrectedField>;

/** A person's correction of one scanned field; `from` keeps the value it replaced. */
export const Fs251Correction = z.object({
  field: Fs251CorrectedField,
  from: z.string().nullable(),
  to: z.string().nullable(),
  correctedBy: objectId(),
  correctedAt: z.date(),
});
export type Fs251Correction = z.infer<typeof Fs251Correction>;

/** The vision model's reading of the page, with the provider's raw answer for audit. */
export const Fs251Vision = z.object({
  model: z.string(),
  response: Fs251VisionResponse,
  // Kept as received; `unknown` because the repository's nested-key types cannot walk a recursive JSON type.
  raw: z.unknown(),
  extractedAt: z.date(),
});
export type Fs251Vision = z.infer<typeof Fs251Vision>;

/**
 * One page of an uploaded FS251 file. Local OCR prepares the page and reads reference text; only the vision model
 * fills the serial, client and premises, preferring confident local OCR for those fields. A record is identified by
 * contract, file content and page (`key`), so uploading the same file again reuses it.
 */
export const Fs251Record = z.object({
  _id: objectId(),
  contract: objectId(),
  key: z.string().regex(/^[0-9a-f]{24}$/),
  file: objectId().describe('UserFile the page belongs to'),
  fileName: z.string(),
  jobId: z.string().describe('The FS251 job that last read this page'),
  page: z.number().int().positive(),
  endPage: z.number().int().positive(),
  serial: z.string().nullable(),
  premises: z.string(),
  client: z.string(),
  statedContract: z.string().nullable(),
  method: z.string(),
  extractionVersion: z.string(),
  warnings: z.array(z.string()),
  extractedText: z.string(),
  referenceFields: Fs251ReferenceFields,
  criticalOcr: Fs251CriticalOcr.nullable(),
  criticalOcrStatus: z.enum(['available', 'failed', 'not_candidate']),
  pageOrientation: PageOrientation.nullable(),
  vision: Fs251Vision.nullable(),
  /**
   * saferp `Certificate` Parts 1–3 as tesseract read them from this page's tables, the rows 地點詳情 shows for the
   * filed certificate. Optional: records read before tables were read are stored without them.
   */
  inspectionItems: z.array(InspectionItem).optional(),
  installationWorks: z.array(InstallationWorkItem).optional(),
  defects: z.array(DefectItem).optional(),
  geography: z.array(GeoEvidence).default([]),
  match: Fs251Match.nullable(),
  /** Every review decision, oldest first; the last one counts. */
  decisions: z.array(Fs251Decision).default([]),
  /** Corrections of the scanned fields, oldest first. A corrected record is not read again by a later job. */
  // Optional: records read before corrections existed are stored without the field, and reads apply no defaults.
  corrections: z.array(Fs251Correction).optional(),
  /**
   * The site the record is filed under while its match is accepted: its address, found or created as saferp's
   * `mergeFs251WithContractualLocation` does; null otherwise.
   */
  location: objectId().nullable().default(null),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type Fs251Record = z.infer<typeof Fs251Record>;

/**
 * Where a record stands, by the PoC's export rule: a superseded file's records and records before the list is
 * confirmed are not filed; a current decision wins; without one, an automatic match counts.
 */
export const Fs251RecordStatus = z.enum([
  'superseded',
  'awaiting_contract_confirmation',
  'awaiting_review',
  'accepted_manual',
  'rejected',
  'accepted_auto',
  'unmatched',
]);
export type Fs251RecordStatus = z.infer<typeof Fs251RecordStatus>;

/** A record as listed: without its page text and raw provider answer, with its derived standing. */
export const Fs251RecordResult = Fs251Record.omit({ extractedText: true, vision: true }).extend({
  visionModel: z.string().nullable(),
  corrections: z.array(Fs251Correction),
  /** Set when a newer upload with the same file name replaced this record's file. */
  superseded: z.boolean(),
  status: Fs251RecordStatus,
  /** The contractual location the record is filed under, if any. */
  acceptedLocationId: objectId().nullable(),
  /** The latest decision was made on an earlier confirmation of the location list. */
  decisionStale: z.boolean(),
  /**
   * saferp `Fs251Location.companyName`: the registered contractor, as corrected or as the vision model read it; empty
   * when the form's contractor box only repeats the authorized signatory.
   */
  companyName: z.string().nullable(),
  /** The person who signed the certificate for the contractor, as the vision model read it. */
  authorizedSignatory: z.string().nullable(),
  /** saferp `Fs251Location.date`: the signing date as printed. */
  date: z.string().nullable(),
  /** saferp `Fs251Location.geoAddress`: the address lookup's selected address for the current premises. */
  geoAddress: z.string().nullable(),
  /** The 類別 the scan's Part 1 codes suggest for the record's sublocation, if any. */
  suggestedType: LocationType.nullable(),
  /** The 類別 of the sublocation the record is filed under. */
  locationType: LocationType.nullable(),
  /** saferp attachment list fields of the site the record is filed under: its name, address and contractual location. */
  locationCode: z.string().nullable(),
  locationName: z.string().nullable(),
  locationContractualCode: z.string().nullable(),
  locationContractualName: z.string().nullable(),
});
export type Fs251RecordResult = z.infer<typeof Fs251RecordResult>;
