import type { Fs251CertificateOcr } from '@erp-ocr/schema';
import { Provider } from '@jig-software/mini-di';
import { EJSON, ObjectId } from 'bson';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Fs251OpenFile, Fs251PageReader } from '../../src/fs251/pageReader';
import { prepareTestApi, type TestApi } from './testApi';

let api: TestApi;
const json = { 'content-type': 'application/json' };
const UPRIGHT = { correction: 0 as const, uncertain: false, probes: [] };
/** A fake FS251 file: a PDF header, then one `PAGE:` line per page, served as each page's text. */
const fs251File = (...pages: string[]) =>
  new TextEncoder().encode(`%PDF-1.4\n${pages.map((page) => `PAGE:${page}`).join('\n')}\n`);

const notOnPage = { status: 'not_on_form' as const, rows: [] };
const blankOcr: Fs251CertificateOcr = {
  method: 'fake',
  skewDegrees: 0,
  parts: { part1AnnualInspection: notOnPage, part2Works: notOnPage, part3Defects: notOnPage },
  contractor: { name: null, registrationNumbers: [] },
  signing: { signatoryName: null, date: null },
  warnings: [],
};

/** A continuation page whose printed titles OCR garbled: its rows still count. */
const continuationOcr: Fs251CertificateOcr = {
  ...blankOcr,
  parts: {
    ...blankOcr.parts,
    part1AnnualInspection: {
      status: 'partial',
      rows: [
        {
          code: '25',
          type: 'Sand Bucket',
          installationLocation: '1/F',
          condition: 'OK',
          completionDate: '10/04/2026',
          dueDate: '09/04/2027',
        },
      ],
    },
    part3Defects: {
      status: 'complete',
      rows: [
        {
          code: '25',
          type: 'Sand Bucket',
          installationLocation: '1/F',
          description: 'Signage faded',
          majorDefect: false,
          comment: 'To replace',
          notificationReference: null,
        },
      ],
    },
  },
  warnings: ['Part 1 row 1 code not confidently read; review'],
};

const certificateOcr: Fs251CertificateOcr = {
  method: 'fake',
  skewDegrees: 0,
  parts: {
    part1AnnualInspection: {
      status: 'complete',
      rows: [
        {
          code: '19',
          type: 'Fire Extinguisher',
          installationLocation: 'Lobby',
          condition: 'OK',
          completionDate: '20/04/2026',
          dueDate: '19/04/2027',
        },
        {
          code: '9',
          type: 'Fire Alarm',
          installationLocation: 'G/F',
          condition: 'OK',
          completionDate: '15/04/2026',
          dueDate: '14/04/2027',
        },
      ],
    },
    part2Works: { status: 'not_on_form', rows: [] },
    part3Defects: { status: 'not_on_form', rows: [] },
  },
  contractor: { name: 'ABC Fire Engineering Ltd', registrationNumbers: ['2/0123'] },
  signing: { signatoryName: 'CHAN Tai Man', date: '20/04/2026' },
  warnings: ['Part 1 row 2: location read unsurely'],
};

/**
 * Serves each page's `PAGE:` text instead of OCR. A page containing `SERIAL=` is the certificate's first page, one
 * containing `MORE` a continuation with more rows; others have no tables.
 */
const fakeReader = {
  session: () => ({
    async open(data: Uint8Array): Promise<Fs251OpenFile> {
      const text = new TextDecoder().decode(data);
      const pages = [...text.matchAll(/^PAGE:(.*)$/gm)].map((m, i) => ({ page: i + 1, text: m[1]! }));
      return {
        pages,
        prepare: async () => ({ image: Buffer.from('png'), orientation: UPRIGHT }),
        ocrText: async (page) => pages[page - 1]!.text,
        certificate: async (page) => {
          const text = pages[page - 1]!.text;
          return text.includes('SERIAL=') ? certificateOcr : text.includes('MORE') ? continuationOcr : blankOcr;
        },
        criticalFields: async (page) => ({
          premises: 'Garden Road',
          serial: pages[page - 1]!.text.match(/SERIAL=(\d+)/)?.[1] ?? null,
          client: 'Client',
          building: '',
          addressText: 'Garden Road',
          layout: 'free_text',
          serialConfidence: 95,
          clientConfidence: 95,
          premisesConfidence: 95,
          method: 'fake',
          regions: { serial: [0, 0, 0, 0], client: [0, 0, 0, 0] },
        }),
        close: async () => {},
      };
    },
    close: async () => {},
  }),
} as unknown as Fs251PageReader;

const send = (method: string, path: string, body?: unknown) =>
  api.fetch(path, { method, ...(body !== undefined && { headers: json, body: JSON.stringify(body) }) });

const addSite = async (jobNumber: string) => {
  const created = await send('POST', '/api/v1/service-contracts', { jobNumber, name: jobNumber });
  const contract = ((await created.json()) as { _id: string })._id;
  const address = { address1: 'Garden Road', chiAddress1: '花園道' };
  await send('POST', '/api/v1/contractual-locations', {
    contract,
    contractualCode: 'G1',
    contractualName: 'Garden',
    region: 'NTE',
    department: 'DH',
    address,
  });
  const site = await send('POST', '/api/v1/locations', {
    contract,
    contractualCode: 'G1',
    name: 'G1.1',
    type: 'FE',
    address,
  });
  expect(site.status).toBe(201);
  return (await site.json()) as { _id: string; fs251DeadlineAt: string | null };
};

const readFile = (bytes: Uint8Array<ArrayBuffer>) => {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'application/pdf' }), 'fs251.pdf');
  return api.fetch('/api/v1/certificates/-/read', { method: 'POST', body: form });
};

const create = (location: string, code: string, extra: { updateLocationFs251Deadline?: string } = {}) => {
  const form = new FormData();
  form.set(
    'data',
    EJSON.stringify({
      location: new ObjectId(location),
      code,
      remark: null,
      issueBy: null,
      signedBy: null,
      signatureImageId: null,
      issuedAt: new Date('2026-04-15T00:00:00.000Z'),
      deadlineAt: null,
      inspectionItems: [
        {
          code: 9,
          typeOfFSI: 'Fire Alarm',
          location: 'G/F',
          commentOnCondition: 'OK',
          completionDate: new Date('2026-04-15T00:00:00.000Z'),
          dueDate: new Date('2027-04-14T00:00:00.000Z'),
        },
      ],
      installationWorks: [],
      defects: [],
      predecessor: false,
    }),
  );
  if (extra.updateLocationFs251Deadline) form.set('updateLocationFs251Deadline', extra.updateLocationFs251Deadline);
  form.append('file', new Blob([fs251File('scan')], { type: 'application/pdf' }), 'fs251.pdf');
  return api.fetch('/api/v1/certificates', { method: 'POST', body: form });
};

beforeAll(async () => {
  api = await prepareTestApi({}, [Provider.value(Fs251PageReader, fakeReader)]);
  await api.start();
  await api.seedUser();
  await api.login();
});

afterAll(async () => {
  await api?.close();
});

describe('certificates', () => {
  it('reads every page of a file and joins their rows to fill the add dialog', async () => {
    const response = await readFile(fs251File('cover letter', 'form SERIAL=10030811386', 'garbled MORE', 'photo'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      page: 2,
      serialNumber: '10030811386',
      // The earliest Part 1 completion date on any page.
      issuedAt: '2026-04-10T00:00:00.000Z',
      deadlineAt: '2027-04-09T00:00:00.000Z',
      inspectionItems: [
        { code: 19, typeOfFSI: 'Fire Extinguisher', location: 'Lobby', completionDate: '2026-04-20T00:00:00.000Z' },
        { code: 9, typeOfFSI: 'Fire Alarm', location: 'G/F' },
        { code: 25, typeOfFSI: 'Sand Bucket', location: '1/F' },
      ],
      installationWorks: [],
      defects: [{ code: 25, outstandingDefects: 'Signage faded', commentOnDefects: 'To replace' }],
      contractorName: 'ABC Fire Engineering Ltd',
      signatoryName: 'CHAN Tai Man',
      signingDate: '20/04/2026',
      warnings: [
        'Page 2: Part 1 row 2: location read unsurely',
        'Page 3: Part 1 row 1 code not confidently read; review',
      ],
    });

    const none = await readFile(fs251File('cover letter'));
    expect(none.status).toBe(200);
    expect(await none.json()).toMatchObject({
      page: null,
      serialNumber: null,
      issuedAt: null,
      inspectionItems: [],
      contractorName: null,
      warnings: [
        expect.stringContaining('No Part 1–3 rows were read on the 1 page(s)'),
        expect.stringContaining('No Part 1 completion date'),
        expect.stringContaining('Serial number not confidently read'),
      ],
    });
  });

  it('adds certificates to a site as saferp attachments, numbering their revisions', async () => {
    const site = await addSite('SC-CERT-ADD');

    const first = await create(site._id, 'CERT-1');
    expect(first.status).toBe(201);
    const certificate = (await first.json()) as { attachment: string; deadlineAt: string };
    // Without a deadline, it is a year less a day after the issue date.
    expect(certificate.deadlineAt).toBe('2027-04-14T00:00:00.000Z');
    const attachment = await api.db.collection('attachment').findOne({ _id: new ObjectId(certificate.attachment) });
    expect(attachment).toMatchObject({
      type: 'certificate',
      links: [{ location: new ObjectId(site._id) }],
      fileType: 'pdf',
      code: 'CERT-1',
      revision: 0,
      predecessor: false,
    });
    // saferp's type, group and uploader text.
    expect(await api.db.collection('userFile').findOne({ _id: attachment!.file })).toMatchObject({
      groupId: 'testGroupId',
      type: 'CertificateSignatureImage',
      uploadedBy: expect.stringMatching(/^[0-9a-f]{24}$/),
    });
    // The site keeps its expiry date unless asked.
    const unchanged = await api.db.collection('location').findOne({ _id: new ObjectId(site._id) });
    expect(unchanged?.fs251DeadlineAt).toEqual(site.fs251DeadlineAt && new Date(site.fs251DeadlineAt));

    const second = await create(site._id, 'CERT-2', { updateLocationFs251Deadline: 'true' });
    expect(second.status).toBe(201);
    const secondAttachment = ((await second.json()) as { attachment: string }).attachment;
    expect((await api.db.collection('attachment').findOne({ _id: new ObjectId(secondAttachment) }))?.revision).toBe(1);
    expect((await api.db.collection('location').findOne({ _id: new ObjectId(site._id) }))?.fs251DeadlineAt).toEqual(
      new Date('2027-04-14T00:00:00.000Z'),
    );

    // The FS251 tab lists both, the whole file each.
    const listed = await api.fetch(`/api/v1/locations/${site._id}/certificates`);
    expect(listed.status).toBe(200);
    const certificates = (await listed.json()) as { attachment: { code: string; page: number | null } }[];
    expect(certificates.map(({ attachment: { code, page } }) => ({ code, page }))).toEqual([
      { code: 'CERT-1', page: null },
      { code: 'CERT-2', page: null },
    ]);
  });

  it('refuses a code already used in the group and an unknown site', async () => {
    const site = await addSite('SC-CERT-REFUSE');
    expect((await create(site._id, 'CERT-DUP')).status).toBe(201);
    expect((await create(site._id, 'CERT-DUP')).status).toBe(409);
    expect((await create(new ObjectId().toHexString(), 'CERT-NONE')).status).toBe(404);
  });
});
