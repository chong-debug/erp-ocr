import type { Fs251CriticalOcr } from '@erp-ocr/schema';
import { ObjectId } from 'bson';
import { describe, expect, it } from 'vitest';

import { type OcrLine, readFormFields } from '../../src/fs251/formFields';
import type { Fs251OpenFile } from '../../src/fs251/pageReader';
import { confidentLocalFields, fileNameSerial, readReferences } from '../../src/fs251/references';

const PAGE_WIDTH = 2480;

/** One OCR line at `y`: each word at its x, 10 px per character, 20 px high, confidence 95 unless given. */
const line = (y: number, ...words: [x: number, text: string, confidence?: number][]): OcrLine => ({
  words: words.map(([x, text, confidence = 95]) => ({
    text,
    confidence,
    bbox: { x0: x, y0: y, x1: x + text.length * 10, y1: y + 20 },
  })),
});

/** Words at increasing x, 10 px apart, as one phrase. */
const phrase = (x: number, text: string, confidence?: number): [number, string, number?][] => {
  let at = x;
  return text.split(' ').map((word) => {
    const placed: [number, string, number?] = [at, word, confidence];
    at += word.length * 10 + 10;
    return placed;
  });
};

// The 2012 e-form: values in boxes below their labels, a QR code at the right edge.
const eForm: OcrLine[] = [
  line(100, ...phrase(50, 'FSD Ref.:'), ...phrase(1700, 'Serial Number')),
  line(140, [1000, '(BAER)', 18], [1700, '10030810941', 96]),
  line(180, ...phrase(600, 'CERTIFICATE OF FIRE SERVICE INSTALLATION')),
  line(200, ...phrase(50, 'Name of Client'), [200, 'FEZ', 44]),
  line(240, ...phrase(50, 'Hospital Authority'), [240, '-', 90], ...phrase(260, 'Prince of Wales Hospital'), [
    2000,
    'EAE]',
    17,
  ]),
  line(300, [50, 'Address'], [2000, ':', 20]),
  line(
    340,
    [50, '|', 85],
    ...phrase(70, 'Prince of Wales Hospital, Main Clinical Block'),
    [530, '&', 92],
    ...phrase(550, 'Trauma Ctr.,'),
    [2000, 'FE', 51],
  ),
  line(380, ...phrase(50, 'No. 30-32 Ngan Shing Street, Sha Tin, NT')),
  line(460, ...phrase(50, 'Type of Building')),
  line(900, ...phrase(50, 'Report No. 12071272024')),
];

// The boxed form: premises parts in boxes right of their labels; the client label is not read.
const boxedForm: OcrLine[] = [
  line(100, ...phrase(2000, 'Serial Number')),
  line(140, [2000, '000000000999'], [2130, '008180']),
  line(180, ...phrase(700, 'CERTIFICATE OF FIRE SERVICE INSTALLATION')),
  line(230, [235, 'i', 14], ...phrase(480, 'Hospital Authority - Tuen Mun Eye Centre')),
  line(280, ...phrase(790, 'Tuen Mun Eye Centre - G03 Class 2.2 D.G. Store')),
  line(300, ...phrase(600, 'Name of Building'), ...phrase(1445, 'Name of Estate/Village')),
  line(310, ...phrase(790, 'No. 1 (Lic. No. L006158)')),
  line(390, ...phrase(790, 'No. 4 Tuen Lee Street')),
  line(
    400,
    ...phrase(600, 'Name of Street/Lot'),
    [1420, 'District'],
    ...phrase(1600, 'Tuen Mun'),
    [1885, 'HK'],
    [2050, 'K'],
  ),
];

describe('FS251 form fields', () => {
  it('reads the e-form values below their labels and drops the QR column', () => {
    const fields = readFormFields(eForm, PAGE_WIDTH);
    expect(fields.layout).toBe('free_text');
    expect(fields.serial?.text).toBe('10030810941');
    expect(fields.client?.text).toBe('Hospital Authority - Prince of Wales Hospital');
    expect(fields.address?.text).toBe(
      'Prince of Wales Hospital, Main Clinical Block & Trauma Ctr., No. 30-32 Ngan Shing Street, Sha Tin, NT',
    );
    expect(fields.building).toBeNull();
  });

  it('reads the boxed form parts right of their labels and an 18-digit serial in two groups', () => {
    const fields = readFormFields(boxedForm, PAGE_WIDTH);
    expect(fields.layout).toBe('structured');
    expect(fields.serial?.text).toBe('000000000999008180');
    // Without its label, the client is the first line after the certificate title.
    expect(fields.client?.text).toBe('Hospital Authority - Tuen Mun Eye Centre');
    expect(fields.building?.text).toBe('Tuen Mun Eye Centre - G03 Class 2.2 D.G. Store No. 1 (Lic. No. L006158)');
    expect(fields.street?.text).toBe('No. 4 Tuen Lee Street');
    expect(fields.district?.text).toBe('Tuen Mun');
    expect(fields.estate).toBeNull();
    expect(fields.address).toBeNull();
  });

  it('reads the boxed form client on its label row', () => {
    const labelled = boxedForm.map((row, index) =>
      index === 3 ? line(230, ...phrase(236, 'Name of Client'), ...phrase(480, 'Hospital Authority - Tuen Mun')) : row,
    );
    // Below the label is the building's row, not the client.
    expect(readFormFields(labelled, PAGE_WIDTH).client?.text).toBe('Hospital Authority - Tuen Mun');
  });

  it('finds no serial without an 11- or 18-digit run near its label, and marks its area for a closer read', () => {
    const fields = readFormFields([line(100, ...phrase(50, 'Serial Number')), line(140, [50, '1003081'])], PAGE_WIDTH);
    expect(fields.serial).toBeNull();
    expect(fields.serialArea).toEqual({ x0: 0, y0: 80, x1: PAGE_WIDTH, y1: 220 });
    expect(readFormFields(eForm, PAGE_WIDTH).serialArea).toBeNull();
  });
});

describe('FS251 local reading', () => {
  const critical = (patch: Partial<Fs251CriticalOcr> = {}): Fs251CriticalOcr => ({
    premises: 'Pok Oi Hospital, Tin Ka Ping Infirmary, Yau Shin Street, Yuen Long, NT',
    serial: '10030811158',
    client: 'Hospital Authority - Pok Oi Hospital',
    building: '',
    addressText: 'Pok Oi Hospital, Tin Ka Ping Infirmary, Yau Shin Street, Yuen Long, NT',
    layout: 'free_text',
    serialConfidence: 94,
    clientConfidence: 95,
    premisesConfidence: 96,
    method: 'tesseract-labels-v2',
    regions: { serial: [0, 0, 0, 0], client: [0, 0, 0, 0] },
    ...patch,
  });
  const certificate = 'CERTIFICATE OF FIRE SERVICE Serial Number Name of Client Address Contract No.: 2823EM21T';
  const file = (pages: { text: string; critical?: Fs251CriticalOcr }[]): Fs251OpenFile => ({
    pages: pages.map(({ text }, i) => ({ page: i + 1, text: text.padEnd(100, ' .') })),
    prepare: async () => ({ image: Buffer.from(''), orientation: { correction: 0, uncertain: false, probes: [] } }),
    ocrText: async () => '',
    // No Part 1–3 tables on these pages.
    certificate: async () => ({
      method: 'fake',
      skewDegrees: 0,
      parts: {
        part1AnnualInspection: { status: 'not_on_form', rows: [] },
        part2Works: { status: 'not_on_form', rows: [] },
        part3Defects: { status: 'not_on_form', rows: [] },
      },
      contractor: { name: null, registrationNumbers: [] },
      signing: { signatoryName: null, date: null },
      warnings: [],
    }),
    criticalFields: async (page) => {
      const read = pages[page - 1]?.critical;
      if (!read) throw new Error('No fields on this page.');
      return read;
    },
    close: async () => {},
  });
  const read = (open: Fs251OpenFile, fileName: string) =>
    readReferences(
      open,
      {
        contract: new ObjectId(),
        file: new ObjectId(),
        fileName,
        sha256: 'sha',
        jobId: 'job',
        contractNumber: '2202EM24T',
      },
      80,
      async () => {},
      new AbortController().signal,
    );

  it('keeps only confident values', () => {
    expect(confidentLocalFields(critical())).toEqual({
      serial: '10030811158',
      client: 'Hospital Authority - Pok Oi Hospital',
      premises: 'Pok Oi Hospital, Tin Ka Ping Infirmary, Yau Shin Street, Yuen Long, NT',
    });
    expect(confidentLocalFields(critical({ serial: '1003081', clientConfidence: 40, premises: 'Hit' }))).toEqual({
      serial: null,
      client: null,
      premises: null,
    });
    expect(confidentLocalFields(null)).toEqual({ serial: null, client: null, premises: null });
  });

  it('finds the serial number in a file name', () => {
    expect(fileNameSerial('10030811158 Pok Oi Hospital_Annual (Sys).pdf')).toBe('10030811158');
    expect(fileNameSerial('1 - 000000000999008180 - Tuen Mun Eye Centre - A000016.pdf')).toBe('000000000999008180');
    expect(fileNameSerial('30744601028 - DG00A41.pdf')).toBe('30744601028');
    expect(fileNameSerial('report 2024.pdf')).toBeNull();
  });

  it('fills a certificate page from local OCR and leaves other pages for vision', async () => {
    const [page, attachment] = await read(
      file([{ text: certificate, critical: critical() }, { text: 'Inspection checklist' }]),
      '10030811158 Pok Oi Hospital.pdf',
    );
    expect(page).toMatchObject({
      serial: '10030811158',
      client: 'Hospital Authority - Pok Oi Hospital',
      premises: 'Pok Oi Hospital, Tin Ka Ping Infirmary, Yau Shin Street, Yuen Long, NT',
      statedContract: '2823EM21T',
      method: 'local-ocr',
      criticalOcrStatus: 'available',
    });
    expect(page!.warnings).toEqual(['Historical/different stated contract: 2823EM21T']);
    expect(attachment).toMatchObject({ serial: null, premises: '', method: 'reference-only' });
    expect(attachment!.warnings).toContain(
      'Awaiting vision extraction; reference OCR does not populate certificate fields',
    );
  });

  it('flags a serial that differs from the file name or between pages, without changing it', async () => {
    const records = await read(
      file([
        { text: certificate, critical: critical() },
        { text: certificate, critical: critical({ serial: '10030811159' }) },
      ]),
      '10030811158 Pok Oi Hospital.pdf',
    );
    expect(records.map((r) => r.serial)).toEqual(['10030811158', '10030811159']);
    expect(records[1]!.warnings).toContain('Serial number differs from the file name (10030811158); review');
    expect(records[0]!.warnings).toContain(
      'Pages of this file show different serial numbers: 10030811158, 10030811159',
    );
  });

  it('leaves unconfident values empty with warnings', async () => {
    const [page] = await read(
      file([{ text: certificate, critical: critical({ serialConfidence: 40, premisesConfidence: 30 }) }]),
      'certificate.pdf',
    );
    expect(page).toMatchObject({ serial: null, premises: '', client: 'Hospital Authority - Pok Oi Hospital' });
    expect(page!.warnings).toEqual(
      expect.arrayContaining([
        'Serial number not confidently transcribed by local OCR; review source image',
        'Missing certificate serial number',
        'Premises not confidently transcribed by local OCR; review source image',
        'Missing address; review source image',
      ]),
    );
  });
});
