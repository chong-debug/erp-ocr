import type { Fs251Record, Fs251VisionResponse } from '@erp-ocr/schema';
import { ObjectId } from 'bson';
import { describe, expect, it } from 'vitest';

import { deadlineFrom, recordDeadline, recordIssuedAt, recordRows } from '../../src/fs251/recordRows';

/** What the filing run stores as the record's saferp certificate: its rows and dates. */
const certificateFromRecord = (read: Fs251Record) => ({
  ...recordRows(read),
  issuedAt: recordIssuedAt(read),
  deadlineAt: recordDeadline(read),
});

type Certificate = NonNullable<Fs251VisionResponse['certificate']>;
type Parts = Certificate['parts'];

const empty = { status: 'complete' as const, rows: [] };
const installation = { code: '19', type: 'Fire Extinguisher', installationLocation: 'G/F Lobby' };

function scanned(parts: Partial<Parts>): Certificate {
  return {
    identity: {
      formNumber: 'FS251',
      printedRevision: '1/2025',
      serialNumber: '10030811386',
      fsdReference: null,
      printedPageNumber: null,
      printedPageCount: null,
    },
    clientName: 'Hospital Authority',
    premises: {
      addressLayout: 'free_text',
      addressText: 'Prince of Wales Hospital',
      block: null,
      building: 'Prince of Wales Hospital',
      estateOrVillage: null,
      streetOrLot: null,
      district: null,
      territory: null,
    },
    classification: { buildingTypes: [], licensedPremisesTypes: [] },
    parts: { part1AnnualInspection: empty, part2Works: empty, part3Defects: empty, ...parts },
    contractor: { name: 'Fire Co', registrationNumbers: [], telephone: null, email: null, address: null },
    signing: {
      signatoryName: 'Chan Tai Man',
      date: '20/03/2024',
      signaturePresent: true,
      stampPresent: null,
      stampText: null,
    },
    remarks: null,
    additionalFields: [],
    issues: [],
  };
}

function record(certificate: Certificate | null, overrides: Partial<Fs251Record> = {}): Fs251Record {
  return {
    _id: new ObjectId(),
    contract: new ObjectId(),
    key: '0'.repeat(24),
    file: new ObjectId(),
    fileName: 'Hospital.pdf',
    jobId: 'job',
    page: 3,
    endPage: 4,
    serial: '10030811386',
    premises: 'Prince of Wales Hospital',
    client: 'Hospital Authority',
    statedContract: null,
    method: 'vision',
    extractionVersion: 'v',
    warnings: [],
    extractedText: '',
    referenceFields: { premises: '', client: '', serial: null, statedContract: null },
    criticalOcr: null,
    criticalOcrStatus: 'not_candidate',
    pageOrientation: null,
    vision: certificate && {
      model: 'm',
      raw: null,
      extractedAt: new Date(),
      response: { role: 'certificate', reason: 'FS251 form', certificate },
    },
    geography: [],
    match: null,
    decisions: [],
    corrections: [],
    location: new ObjectId(),
    createdAt: new Date('2024-04-01T00:00:00Z'),
    updatedAt: new Date('2024-04-02T00:00:00Z'),
    ...overrides,
  };
}

const utc = (text: string) => new Date(`${text}T00:00:00Z`);

describe('FS251 certificate from a scan', () => {
  it("maps Parts 1–3 to saferp's rows, parsing codes and day-first dates", () => {
    const certificate = certificateFromRecord(
      record(
        scanned({
          part1AnnualInspection: {
            status: 'complete',
            rows: [
              { ...installation, condition: 'Satisfactory', completionDate: '15/03/2024', dueDate: '14/03/2025' },
              { ...installation, code: ' 24 ', condition: ' ', completionDate: '10-3-24', dueDate: 'N/A' },
            ],
          },
          part2Works: {
            status: 'complete',
            rows: [
              {
                ...installation,
                natureOfWork: 'Repair',
                condition: 'Good',
                completionDate: '01.02.2024',
                notificationReference: 'FSD-1',
              },
            ],
          },
          part3Defects: {
            status: 'partial',
            rows: [
              {
                ...installation,
                code: 'x',
                description: 'Pressure low',
                majorDefect: true,
                comment: 'Refill',
                notificationReference: null,
              },
            ],
          },
        }),
      ),
    );
    expect(certificate.inspectionItems).toEqual([
      {
        code: 19,
        typeOfFSI: 'Fire Extinguisher',
        location: 'G/F Lobby',
        commentOnCondition: 'Satisfactory',
        completionDate: utc('2024-03-15'),
        dueDate: utc('2025-03-14'),
      },
      {
        code: 24,
        typeOfFSI: 'Fire Extinguisher',
        location: 'G/F Lobby',
        commentOnCondition: null,
        completionDate: utc('2024-03-10'),
        dueDate: null,
      },
    ]);
    expect(certificate.installationWorks).toEqual([
      {
        code: 19,
        typeOfFSI: 'Fire Extinguisher',
        location: 'G/F Lobby',
        natureOfWork: 'Repair',
        commentOnCondition: 'Good',
        completionDate: utc('2024-02-01'),
      },
    ]);
    expect(certificate.defects).toEqual([
      {
        code: null,
        typeOfFSI: 'Fire Extinguisher',
        location: 'G/F Lobby',
        outstandingDefects: 'Pressure low',
        commentOnDefects: 'Refill',
      },
    ]);
  });

  it('issues on the earliest Part 1 completion date and expires a year less a day later', () => {
    const rows = ['15/03/2024', 'unreadable', '10/03/2024'].map((completionDate) => ({
      ...installation,
      condition: null,
      completionDate,
      dueDate: null,
    }));
    const certificate = certificateFromRecord(record(scanned({ part1AnnualInspection: { status: 'complete', rows } })));
    expect(certificate.issuedAt).toEqual(utc('2024-03-10'));
    expect(certificate.deadlineAt).toEqual(utc('2025-03-09'));
  });

  it('has no dates or rows without a readable scan', () => {
    const unread = record(null);
    expect(recordIssuedAt(unread)).toBeNull();
    expect(certificateFromRecord(unread)).toMatchObject({
      inspectionItems: [],
      installationWorks: [],
      defects: [],
      issuedAt: null,
      deadlineAt: null,
    });
    expect(certificateFromRecord(record(scanned({}))).issuedAt).toBeNull();
  });

  it('uses the rows tesseract stored on the record before those the vision model read', () => {
    const vision = scanned({
      part1AnnualInspection: {
        status: 'complete',
        rows: [{ ...installation, condition: 'OK', completionDate: '01/01/2024', dueDate: '31/12/2024' }],
      },
    });
    const stored = {
      code: 24,
      typeOfFSI: 'Water Type F.E.',
      location: '1/F',
      commentOnCondition: 'OK',
      completionDate: utc('2024-02-29'),
      dueDate: utc('2025-02-27'),
    };
    expect(
      certificateFromRecord(record(vision, { inspectionItems: [stored], installationWorks: [], defects: [] })),
    ).toMatchObject({ inspectionItems: [stored], issuedAt: utc('2024-02-29'), deadlineAt: utc('2025-02-27') });
    // Stored but empty: the vision rows count.
    expect(
      certificateFromRecord(record(vision, { inspectionItems: [], installationWorks: [], defects: [] })),
    ).toMatchObject({ inspectionItems: [{ code: 19 }], issuedAt: utc('2024-01-01') });
  });
});

describe('FS251 deadline', () => {
  it("expires a year less a day after issue, as saferp's date-fns rule", () => {
    const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
    expect(deadlineFrom(day('2026-04-15'))).toEqual(day('2027-04-14'));
    expect(deadlineFrom(day('2026-01-01'))).toEqual(day('2026-12-31'));
    expect(deadlineFrom(day('2023-03-01'))).toEqual(day('2024-02-29'));
    expect(deadlineFrom(day('2024-02-29'))).toEqual(day('2025-02-27'));
  });
});
