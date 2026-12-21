import { JobTimeoutError, OUTBOX_COLLECTION } from '@erp-ocr/jobs';
import { type Fs251VisionResponse, newLocationDefaults } from '@erp-ocr/schema';
import { container, Provider } from '@jig-software/mini-di';
import { ObjectId } from 'bson';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AlsGeocoder } from '../../src/fs251/als';
import { OpenRouterError, OpenRouterService, type StructuredRequest } from '../../src/fs251/openRouter';
import { type Fs251OpenFile, Fs251PageReader } from '../../src/fs251/pageReader';
import { Fs251ExtractionHandler } from '../../src/jobs/fs251Extraction';
import { prepareTestApi, type TestApi } from './testApi';

let api: TestApi;
const json = { 'content-type': 'application/json' };
const UPRIGHT = { correction: 0 as const, uncertain: false, probes: [] };

/**
 * A fake FS251 file: a PDF header, then one `PAGE:` line per page. The fake reader serves those lines as each page's
 * text instead of running OCR; a file containing `BROKEN` cannot be opened. A page containing `LOCAL` is a certificate
 * whose labelled fields local OCR reads from its `SERIAL=`, `CLIENT=` and `PREMISES=` markers.
 */
const fs251File = (...pages: string[]) =>
  new TextEncoder().encode(`%PDF-1.4\n${pages.map((page) => `PAGE:${page}`).join('\n')}\n`);

const fakeReader = {
  session: () => ({
    async open(data: Uint8Array): Promise<Fs251OpenFile> {
      const text = new TextDecoder().decode(data);
      if (text.includes('BROKEN')) throw new Error('The file could not be read.');
      const pages = [...text.matchAll(/^PAGE:(.*)$/gm)].map((m, i) => ({ page: i + 1, text: m[1]! }));
      return {
        pages,
        prepare: async () => ({ image: Buffer.from('png'), orientation: UPRIGHT }),
        ocrText: async (page) => pages[page - 1]!.text,
        // A page's `ROWS=` marker lists the codes of its Part 1 rows, completed on 15/03/2024.
        certificate: async (page) => {
          const codes = pages[page - 1]!.text.match(/ROWS=([\d,]+)/)?.[1]?.split(',') ?? [];
          const none = { status: 'not_on_form' as const, rows: [] };
          return {
            method: 'fake',
            skewDegrees: 0,
            parts: {
              part1AnnualInspection: {
                status: 'complete' as const,
                rows: codes.map((code) => ({
                  code,
                  type: `FSI ${code}`,
                  installationLocation: 'G/F',
                  condition: 'OK',
                  completionDate: '15/03/2024',
                  dueDate: '14/03/2025',
                })),
              },
              part2Works: none,
              part3Defects: none,
            },
            contractor: { name: null, registrationNumbers: [] },
            signing: { signatoryName: null, date: null },
            warnings: codes.length ? ['Part 1 row 1 location not confidently read; review'] : [],
          };
        },
        criticalFields: async (page) => {
          const text = pages[page - 1]!.text;
          if (!text.includes('LOCAL')) throw new Error('Not a certificate in these tests.');
          const marker = (name: string) => text.match(new RegExp(`${name}=([^;]+)`))?.[1] ?? '';
          return {
            premises: marker('PREMISES'),
            serial: marker('SERIAL') || null,
            client: marker('CLIENT'),
            building: '',
            addressText: marker('PREMISES'),
            layout: 'free_text',
            serialConfidence: 95,
            clientConfidence: 95,
            premisesConfidence: 95,
            method: 'fake',
            regions: { serial: [0, 0, 0, 0], client: [0, 0, 0, 0] },
          };
        },
        close: async () => {},
      };
    },
    close: async () => {},
  }),
} as unknown as Fs251PageReader;

/** An ALS suggestion for one building at the given coordinates. */
const suggestion = (name: string, geoAddress: string, latitude: string, longitude: string) => ({
  Address: {
    PremisesAddress: {
      EngPremisesAddress: { BuildingName: name },
      GeoAddress: geoAddress,
      GeospatialInformation: [{ Latitude: latitude, Longitude: longitude }],
    },
  },
});

/** ALS finds the confirmed clinic exactly, and two candidates for any other building. */
const fakeAls = {
  lookup: async (query: string) => ({
    SuggestedAddress:
      query === 'Kwai Chung Clinic'
        ? [suggestion('Kwai Chung Clinic', 'GEO-1', '22.36', '114.13')]
        : [
            suggestion(`${query} North`, 'GEO-2', '22.4', '114.1'),
            suggestion(`${query} South`, 'GEO-3', '22.3', '114.2'),
          ],
  }),
} as unknown as AlsGeocoder;

const empty = { status: 'complete' as const, rows: [] };

/**
 * The fake vision model reads `PREMISES=`, `BUILDING=`, `SERIAL=`, `COMPLETION=` (a Part 1 completion date) and
 * `CONTRADICTS` from the page text it was given.
 */
const visionCalls: string[] = [];
const fakeOpenRouter = {
  configured: true,
  visionModels: async () => [{ id: 'qwen/vl', name: 'Qwen VL' }],
  visionModel: async (id: string) => {
    if (id !== 'qwen/vl') throw new OpenRouterError('The vision model is unavailable.');
    return { id };
  },
  budget: async () => ({ status: 'ready', remaining: 5, limit: 10, committed: 1, pending: 0, error: null }),
  async structuredCall<T>({ modelId }: StructuredRequest<T>) {
    visionCalls.push(modelId);
    const page = pagesForVision.shift() ?? '';
    const response: Fs251VisionResponse = {
      // `CONTRADICTS` makes the reply contradict itself: an attachment page carrying a certificate.
      role: page.includes('CONTRADICTS') ? 'attachment' : 'certificate',
      reason: 'FS251',
      certificate: {
        identity: {
          formNumber: null,
          printedRevision: null,
          serialNumber: page.match(/SERIAL=(\d+)/)?.[1] ?? null,
          fsdReference: null,
          printedPageNumber: null,
          printedPageCount: null,
        },
        clientName: 'Hospital Authority',
        premises: {
          addressLayout: 'free_text',
          addressText: page.match(/PREMISES=([^;]+)/)?.[1] ?? null,
          block: null,
          building: page.match(/BUILDING=([^;]+)/)?.[1] ?? null,
          estateOrVillage: null,
          streetOrLot: null,
          district: null,
          territory: null,
        },
        classification: { buildingTypes: [], licensedPremisesTypes: [] },
        parts: {
          part1AnnualInspection: {
            status: 'complete',
            rows: [...page.matchAll(/COMPLETION=([^;]+)/g)].map(([, completionDate]) => ({
              code: '1',
              type: null,
              installationLocation: null,
              condition: null,
              completionDate: completionDate ?? null,
              dueDate: null,
            })),
          },
          part2Works: empty,
          part3Defects: empty,
        },
        contractor: { name: null, registrationNumbers: [], telephone: null, email: null, address: null },
        signing: { signatoryName: null, date: null, signaturePresent: null, stampPresent: null, stampText: null },
        remarks: null,
        additionalFields: [],
        issues: [],
      },
    };
    return { output: response as T, raw: { id: 'generation' } };
  },
} as unknown as OpenRouterService;

/** The page texts the fake vision model reads next, in call order. */
let pagesForVision: string[] = [];

interface Receipt {
  filename: string;
  file: string;
  action: string;
}

interface RecordRow {
  _id: string;
  file: string;
  fileName: string;
  page: number;
  serial: string | null;
  premises: string;
  warnings: string[];
  status: string;
  superseded: boolean;
  acceptedLocationId: string | null;
  decisionStale: boolean;
  visionModel: string | null;
  geography: { id: string; status: string; selectedId: string | null; candidates: { id: string }[] }[];
  match: { status: string; candidates: { contractualLocation: string }[] } | null;
  location: string | null;
  locationCode: string | null;
  locationType: string | null;
}

interface SiteRow {
  _id: string;
  region: string | null;
  fs251DeadlineAt: string | null;
  attachments?: { _id: string; type: string; code: string }[];
}

interface Groups {
  groups: {
    contractualLocation: { contractualCode: string };
    locations: {
      _id: string;
      name: string | null;
      type: string | null;
      address: { address1: string; address2?: string | null; address3?: string | null };
    }[];
  }[];
}

const submit = (contractId: string, files: { bytes: Uint8Array<ArrayBuffer>; name: string }[], mode = 'local') => {
  const form = new FormData();
  form.set('contractId', contractId);
  form.set('mode', mode);
  for (const { bytes, name } of files) form.append('file', new Blob([bytes], { type: 'application/pdf' }), name);
  return api.fetch('/api/v1/fs251/jobs', { method: 'POST', body: form });
};

const submitJob = async (
  contractId: string,
  files: { bytes: Uint8Array<ArrayBuffer>; name: string }[],
  mode = 'local',
) => {
  const response = await submit(contractId, files, mode);
  expect(response.status).toBe(202);
  return (await response.json()) as { jobId: string | null; receipts: Receipt[] };
};

const post = (path: string, body?: unknown) =>
  api.fetch(path, { method: 'POST', ...(body !== undefined && { headers: json, body: JSON.stringify(body) }) });

const createContract = async (jobNumber: string) => {
  const response = await post('/api/v1/service-contracts', { jobNumber, name: `${jobNumber} name` });
  expect(response.status).toBe(201);
  return ((await response.json()) as { _id: string })._id;
};

const addLocation = async (contract: string, contractualCode: string, contractualName: string) => {
  const response = await post('/api/v1/contractual-locations', {
    contract,
    contractualCode,
    contractualName,
    region: 'NTW',
    address: { address1: '', chiAddress1: '' },
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as { _id: string })._id;
};

const runJob = async (jobId: string) =>
  (await container.resolve(Fs251ExtractionHandler)).run(jobId, { signal: new AbortController().signal });

const progress = async (jobId: string) =>
  (await (await api.fetch(`/api/v1/fs251/jobs/${jobId}/progress`)).json()) as Record<string, unknown>;

const records = async (contract: string) => {
  const response = await api.fetch(`/api/v1/fs251/records?contractId=${contract}`);
  expect(response.status).toBe(200);
  return (await response.json()) as RecordRow[];
};

beforeAll(async () => {
  api = await prepareTestApi({}, [
    Provider.value(Fs251PageReader, fakeReader),
    Provider.value(AlsGeocoder, fakeAls),
    Provider.value(OpenRouterService, fakeOpenRouter),
    Fs251ExtractionHandler,
  ]);
  await api.start();
  await api.seedUser();
  await api.login();
});

afterAll(async () => {
  await api?.close();
});

describe('FS251 local extraction', () => {
  it('stores the files, queues a job and reads one record per page', async () => {
    const contract = await createContract('FS-LOCAL');
    const { jobId, receipts } = await submitJob(contract, [
      { bytes: fs251File('first page', 'second page'), name: 'certs.pdf' },
    ]);
    expect(receipts).toEqual([{ filename: 'certs.pdf', file: expect.any(String), action: 'uploaded' }]);
    expect(await progress(jobId!)).toMatchObject({ status: 'queued', mode: 'local', documentName: 'certs.pdf' });
    expect(await api.db.collection(OUTBOX_COLLECTION).countDocuments()).toBe(1);
    const inProgress = await api.fetch(`/api/v1/fs251/jobs?type=in-progress&contractId=${contract}`);
    expect(((await inProgress.json()) as unknown[]).length).toBe(1);

    await runJob(jobId!);
    expect(await progress(jobId!)).toMatchObject({
      status: 'done',
      recordCount: 2,
      pagesProcessed: 2,
      totalPages: 2,
    });
    const done = await api.fetch(`/api/v1/fs251/jobs?type=done&contractId=${contract}`);
    expect(((await done.json()) as { jobId: string }[]).map((job) => job.jobId)).toEqual([jobId]);

    const rows = await records(contract);
    expect(rows.map((row) => [row.page, row.status, row.serial, row.premises])).toEqual([
      [1, 'awaiting_contract_confirmation', null, ''],
      [2, 'awaiting_contract_confirmation', null, ''],
    ]);
    expect(rows[0]!.warnings).toContain(
      'Awaiting vision extraction; reference OCR does not populate certificate fields',
    );
    expect(rows[0]).not.toHaveProperty('extractedText');

    // The page links of the source file still go through the user-file endpoint.
    const source = await api.fetch(`/api/v1/user-files/${rows[0]!.file}/content`);
    expect(source.status).toBe(200);
  });

  it("stores each page's Part 1–3 rows read by tesseract, and adds them to a reviewed record", async () => {
    const contract = await createContract('FS-ROWS');
    const bytes = fs251File('cover ROWS=19,24', 'schedule');
    const { jobId } = await submitJob(contract, [{ bytes, name: 'rows.pdf' }]);
    await runJob(jobId!);
    const stored = await api.db
      .collection('fs251Records')
      .find({ contract: new ObjectId(contract) })
      .sort({ page: 1 })
      .toArray();
    expect(stored.map((record) => record.inspectionItems?.map((row: { code: number }) => row.code))).toEqual([
      [19, 24],
      [],
    ]);
    expect(stored[0]).toMatchObject({
      inspectionItems: [
        {
          code: 19,
          typeOfFSI: 'FSI 19',
          location: 'G/F',
          commentOnCondition: 'OK',
          completionDate: new Date('2024-03-15T00:00:00.000Z'),
          dueDate: new Date('2025-03-14T00:00:00.000Z'),
        },
        { code: 24 },
      ],
      installationWorks: [],
      defects: [],
      warnings: expect.arrayContaining(['Part 1 row 1 location not confidently read; review']),
    });

    // The review dialog lists them from the record list.
    const listed = await api.fetch(`/api/v1/fs251/records?contractId=${contract}`);
    const results = (await listed.json()) as { page: number; inspectionItems: { code: number }[] }[];
    expect(results.find((row) => row.page === 1)?.inspectionItems.map((row) => row.code)).toEqual([19, 24]);

    // A reviewed record read before tables were read gets its rows from the next upload; its review is kept.
    const decision = {
      action: 'reject',
      contractualLocation: null,
      note: 'kept',
      decidedBy: new ObjectId(),
      decidedAt: new Date(),
      locationsConfirmedAt: null,
    };
    await api.db
      .collection('fs251Records')
      .updateOne(
        { _id: stored[0]!._id },
        { $unset: { inspectionItems: '', installationWorks: '', defects: '' }, $set: { decisions: [decision] } },
      );
    const again = await submitJob(contract, [{ bytes, name: 'rows.pdf' }]);
    await runJob(again.jobId!);
    const refreshed = await api.db.collection('fs251Records').findOne({ _id: stored[0]!._id });
    expect(refreshed?.inspectionItems.map((row: { code: number }) => row.code)).toEqual([19, 24]);
    expect(refreshed?.decisions).toHaveLength(1);
  });

  it('reads a re-uploaded file again, skips earlier versions and supersedes replaced files', async () => {
    const contract = await createContract('FS-VERSIONS');
    const first = fs251File('version one');
    const { jobId } = await submitJob(contract, [{ bytes: first, name: 'Report.pdf' }]);
    await runJob(jobId!);

    const again = await submitJob(contract, [{ bytes: first, name: 'renamed.pdf' }]);
    expect(again.receipts.map((r) => r.action)).toEqual(['duplicate']);
    expect(again.jobId).not.toBeNull();
    await runJob(again.jobId!);
    expect(await api.db.collection('fs251Records').countDocuments({ fileName: 'Report.pdf' })).toBe(1);

    const replaced = await submitJob(contract, [{ bytes: fs251File('version two'), name: 'report.PDF' }]);
    expect(replaced.receipts.map((r) => r.action)).toEqual(['new_version']);
    await runJob(replaced.jobId!);
    const rows = await records(contract);
    expect(rows.map((row) => [row.fileName, row.superseded, row.status])).toEqual([
      ['Report.pdf', true, 'superseded'],
      ['report.PDF', false, 'awaiting_contract_confirmation'],
    ]);

    const archived = await submitJob(contract, [{ bytes: first, name: 'Report.pdf' }]);
    expect(archived).toEqual({ jobId: null, receipts: [expect.objectContaining({ action: 'duplicate_archived' })] });
  });

  it('fills certificate fields from local OCR and reads older readings again, never decided ones', async () => {
    const contract = await createContract('FS-LOCAL-FIELDS');
    const page =
      'CERTIFICATE OF FIRE SERVICE Name of Client LOCAL;SERIAL=10030810001;CLIENT=Hospital Authority;PREMISES=Kwai Chung Clinic, Kwai Chung';
    const bytes = fs251File(page, 'second page');
    const { jobId } = await submitJob(contract, [{ bytes, name: '10030810001.pdf' }]);
    await runJob(jobId!);
    const [read, other] = await records(contract);
    expect(read).toMatchObject({
      serial: '10030810001',
      client: 'Hospital Authority',
      premises: 'Kwai Chung Clinic, Kwai Chung',
      method: 'local-ocr',
      warnings: [],
    });
    expect(other).toMatchObject({ serial: null, method: 'reference-only' });

    // A reading made by an earlier version is read again by a local job; a decided record is left alone.
    const recordsOf = api.db.collection('fs251Records');
    const old = { extractionVersion: 'fs251-v5-critical-ocr', serial: null, premises: '', client: '' };
    await recordsOf.updateMany({ contract: new ObjectId(contract) }, { $set: old });
    await recordsOf.updateOne(
      { contract: new ObjectId(contract), page: 2 },
      {
        $set: {
          decisions: [
            {
              action: 'reject',
              contractualLocation: null,
              note: '',
              decidedBy: new ObjectId(),
              decidedAt: new Date(),
              locationsConfirmedAt: new Date(),
            },
          ],
        },
      },
    );
    const again = await submitJob(contract, [{ bytes, name: '10030810001.pdf' }]);
    await runJob(again.jobId!);
    const [reread, decided] = await records(contract);
    expect(reread).toMatchObject({ serial: '10030810001', premises: 'Kwai Chung Clinic, Kwai Chung' });
    expect(decided).toMatchObject({ extractionVersion: 'fs251-v5-critical-ocr' });
  });

  it('marks an unreadable file as failed and lets it be resumed once', async () => {
    const contract = await createContract('FS-BROKEN');
    const { jobId } = await submitJob(contract, [{ bytes: fs251File('BROKEN'), name: 'broken.pdf' }]);
    await runJob(jobId!);
    expect(await progress(jobId!)).toMatchObject({ status: 'failed', errorMessage: 'The file could not be read.' });
    const resumed = await post(`/api/v1/fs251/jobs/${jobId}/resume`);
    expect(resumed.status).toBe(202);
    expect(await resumed.json()).toMatchObject({ status: 'queued', errorMessage: null });
    expect((await post(`/api/v1/fs251/jobs/${jobId}/resume`)).status).toBe(409);
  });

  it('lets a person correct the scanned serial, client and address of an undecided record', async () => {
    const contract = await createContract('FS-CORRECT');
    const eye = await addLocation(contract, 'A2.44', 'Tuen Mun Eye Centre');
    await addLocation(contract, 'A2.22', 'Tuen Mun Hospital - Record Store');
    expect((await post('/api/v1/contractual-locations/-/confirm', { contract })).status).toBe(200);
    const page =
      'CERTIFICATE OF FIRE SERVICE Name of Client LOCAL;SERIAL=10030810007;CLIENT=Hospital Authorty;PREMISES=Name of Store, No. 4 Tuen Street';
    const bytes = fs251File(page);
    const { jobId } = await submitJob(contract, [{ bytes, name: '10030810001.pdf' }]);
    await runJob(jobId!);
    const [scanned] = await records(contract);
    expect(scanned).toMatchObject({
      serial: '10030810007',
      warnings: [expect.stringContaining('Serial number differs')],
    });
    const correct = (body: unknown) =>
      api.fetch(`/api/v1/fs251/records/${scanned!._id}`, {
        method: 'PATCH',
        headers: json,
        body: JSON.stringify(body),
      });

    expect((await correct({ serial: '1234' })).status).toBe(400);
    expect((await correct({})).status).toBe(400);
    const corrected = await correct({
      serial: '000000000 999008180',
      client: 'Hospital Authority - Tuen Mun Eye Centre',
      premises: 'Tuen Mun Eye Centre - G03 Class 2.2 D.G. Store No. 1, No. 4 Tuen Lee Street, Tuen Mun, NT',
    });
    expect(corrected.status).toBe(200);
    const row = (await corrected.json()) as RecordRow & Record<string, unknown>;
    expect(row).toMatchObject({
      serial: '000000000999008180',
      client: 'Hospital Authority - Tuen Mun Eye Centre',
      warnings: [],
      corrections: [
        { field: 'serial', from: '10030810007', to: '000000000999008180' },
        { field: 'client', from: 'Hospital Authorty' },
        { field: 'premises', from: 'Name of Store, No. 4 Tuen Street' },
      ],
    });
    // The new address is matched again.
    expect(row.match?.candidates[0]?.contractualLocation).toBe(eye);

    // The company name is corrected like the scanned fields; the local reading has none.
    const company = await correct({ companyName: ' ATAL Engineering Co., Ltd ' });
    expect(await company.json()).toMatchObject({
      companyName: 'ATAL Engineering Co., Ltd',
      authorizedSignatory: null,
      corrections: [{}, {}, {}, { field: 'companyName', from: null, to: 'ATAL Engineering Co., Ltd' }],
    });

    // A later reading of the same file leaves the corrected record alone.
    const again = await submitJob(contract, [{ bytes, name: '10030810001.pdf' }]);
    await runJob(again.jobId!);
    expect((await records(contract))[0]).toMatchObject({ serial: '000000000999008180' });

    // An accepted record is reopened before it is corrected, so a filed site never changes its address silently.
    await post(`/api/v1/fs251/records/${scanned!._id}/decision`, {
      action: 'approve',
      contractualLocation: eye,
      type: 'FE',
    });
    expect((await correct({ client: 'Someone else' })).status).toBe(409);
    await post(`/api/v1/fs251/records/${scanned!._id}/decision`, { action: 'reopen' });
    expect((await correct({ client: 'Someone else' })).status).toBe(200);
  });

  it('fails a run past its time limit for a user to resume, instead of retrying it', async () => {
    const contract = await createContract('FS-TIMEOUT');
    const { jobId } = await submitJob(contract, [{ bytes: fs251File('page'), name: 'slow.pdf' }]);
    const controller = new AbortController();
    controller.abort(new JobTimeoutError());
    await (await container.resolve(Fs251ExtractionHandler)).run(jobId!, { signal: controller.signal });
    expect(await progress(jobId!)).toMatchObject({
      status: 'failed',
      errorMessage: 'The run took longer than 60 minutes. Resume it to continue; pages already read are kept.',
    });
    // A worker shutdown is not a failure: the worker retries the run.
    const { jobId: other } = await submitJob(contract, [{ bytes: fs251File('page'), name: 'stopped.pdf' }]);
    const shutdown = new AbortController();
    shutdown.abort(new Error('shutdown'));
    await expect(
      (await container.resolve(Fs251ExtractionHandler)).run(other!, { signal: shutdown.signal }),
    ).rejects.toThrow();
  });

  it('lists, corrects and re-reads records stored before corrections existed', async () => {
    const contract = await createContract('FS-OLD');
    const bytes = fs251File('LOCAL SERIAL=10030810003');
    const { jobId } = await submitJob(contract, [{ bytes, name: '10030810003.pdf' }]);
    await runJob(jobId!);
    await api.db.collection('fs251Records').updateMany({}, { $unset: { corrections: '' } });

    const [old] = await records(contract);
    expect(old).toMatchObject({ corrections: [], companyName: null });
    const corrected = await api.fetch(`/api/v1/fs251/records/${old!._id}`, {
      method: 'PATCH',
      headers: json,
      body: JSON.stringify({ client: 'Hospital Authority' }),
    });
    expect(corrected.status).toBe(200);
    await api.db.collection('fs251Records').updateMany({}, { $unset: { corrections: '' } });
    const again = await submitJob(contract, [{ bytes, name: '10030810003.pdf' }]);
    await runJob(again.jobId!);
    expect(await progress(again.jobId!)).toMatchObject({ status: 'done' });
  });

  it('deletes a failed job and keeps the records of a deleted finished job', async () => {
    const contract = await createContract('FS-DELETE');
    const failed = await submitJob(contract, [{ bytes: fs251File('BROKEN'), name: 'broken.pdf' }]);
    await runJob(failed.jobId!);
    const remove = (jobId: string) => api.fetch(`/api/v1/fs251/jobs/${jobId}/progress`, { method: 'DELETE' });
    expect((await remove(failed.jobId!)).status).toBe(200);
    expect((await api.fetch(`/api/v1/fs251/jobs/${failed.jobId}/progress`)).status).toBe(404);
    const listed = await api.fetch(`/api/v1/fs251/jobs?type=in-progress&contractId=${contract}`);
    expect(await listed.json()).toEqual([]);

    const done = await submitJob(contract, [{ bytes: fs251File('LOCAL SERIAL=10030810002'), name: '10030810002.pdf' }]);
    await runJob(done.jobId!);
    const before = await records(contract);
    expect(before.length).toBeGreaterThan(0);
    expect((await remove(done.jobId!)).status).toBe(200);
    expect(await records(contract)).toHaveLength(before.length);
    expect((await remove(done.jobId!)).status).toBe(404);

    // The file stays known through its records: uploading it again reads the same file, not a second copy.
    const again = await submitJob(contract, [
      { bytes: fs251File('LOCAL SERIAL=10030810002'), name: '10030810002.pdf' },
    ]);
    expect(again.receipts).toEqual([expect.objectContaining({ action: 'duplicate', file: before[0]!.file })]);
    await runJob(again.jobId!);
    expect(await progress(again.jobId!)).toMatchObject({ status: 'done', recordCount: before.length });
    expect((await records(contract)).every((record) => !record.superseded)).toBe(true);
  });

  it('refuses to delete a job while it runs', async () => {
    const contract = await createContract('FS-RUNNING');
    const { jobId } = await submitJob(contract, [{ bytes: fs251File('x'), name: 'running.pdf' }]);
    await api.db.collection('fs251JobProgress').updateOne({ jobId }, { $set: { status: 'processing' } });
    expect((await api.fetch(`/api/v1/fs251/jobs/${jobId}/progress`, { method: 'DELETE' })).status).toBe(409);
  });

  it('rejects other file types, missing files and unknown contracts or jobs', async () => {
    const contract = await createContract('FS-REJECT');
    const text = await submit(contract, [{ bytes: new TextEncoder().encode('hello'), name: 'notes.txt' }]);
    expect(text.status).toBe(400);
    expect((await submit(contract, [])).status).toBe(400);
    expect((await submit(new ObjectId().toHexString(), [{ bytes: fs251File('x'), name: 'a.pdf' }])).status).toBe(404);
    expect((await api.fetch('/api/v1/fs251/jobs/unknown/progress')).status).toBe(404);
    expect((await api.fetch(`/api/v1/fs251/records?contractId=${new ObjectId().toHexString()}`)).status).toBe(404);
  });
});

describe('FS251 vision extraction and review', () => {
  it('refuses vision jobs until a model is chosen', async () => {
    const contract = await createContract('FS-NO-MODEL');
    const settings = await api.fetch('/api/v1/fs251/vision');
    expect(await settings.json()).toMatchObject({ configured: true, model: null, models: [{ id: 'qwen/vl' }] });
    expect((await submit(contract, [{ bytes: fs251File('x'), name: 'a.pdf' }], 'vision')).status).toBe(409);
    const unknown = await api.fetch('/api/v1/fs251/vision/model', {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ model: 'other/model' }),
    });
    expect(unknown.status).toBe(400);
  });

  it('reads with the vision model, geocodes, matches, and records review decisions', async () => {
    const chosen = await api.fetch('/api/v1/fs251/vision/model', {
      method: 'PUT',
      headers: json,
      body: JSON.stringify({ model: 'qwen/vl' }),
    });
    expect(chosen.status).toBe(200);
    expect(await chosen.json()).toMatchObject({ model: 'qwen/vl', budget: { remaining: 5 } });

    const contract = await createContract('FS-VISION');
    const clinic = await addLocation(contract, 'A1', 'Kwai Chung Clinic');
    const other = await addLocation(contract, 'A2', 'Tsuen Wan Hospital');
    await api.db
      .collection('contractualLocation')
      .updateOne({ contractualCode: 'A1' }, { $set: { geometry: { type: 'Point', coordinates: [114.13, 22.36] } } });
    expect((await post('/api/v1/contractual-locations/-/confirm', { contract })).status).toBe(200);

    const pages = ['PREMISES=Kwai Chung Clinic;SERIAL=10030811386', 'PREMISES=Somewhere Else;SERIAL=10030811386'];
    pagesForVision = [...pages];
    const { jobId } = await submitJob(contract, [{ bytes: fs251File(...pages), name: 'vision.pdf' }], 'vision');
    expect(await progress(jobId!)).toMatchObject({ mode: 'vision', visionModel: 'qwen/vl' });
    await runJob(jobId!);
    expect(visionCalls).toEqual(['qwen/vl', 'qwen/vl']);

    let [first, second] = await records(contract);
    expect(first).toMatchObject({
      serial: '10030811386',
      premises: 'Kwai Chung Clinic',
      visionModel: 'qwen/vl',
      status: 'accepted_auto',
      acceptedLocationId: clinic,
    });
    expect(first!.geography[0]).toMatchObject({ status: 'resolved' });
    expect(second!.warnings).toContain(`Repeated serial number; compare record ${first!._id}`);
    expect(second!.status).toBe('unmatched');

    // The same pages are not paid for again.
    const rerun = await submitJob(contract, [{ bytes: fs251File(...pages), name: 'vision.pdf' }], 'vision');
    await runJob(rerun.jobId!);
    expect(visionCalls).toHaveLength(2);

    const decide = (id: string, body: unknown) => post(`/api/v1/fs251/records/${id}/decision`, body);
    expect((await decide(second!._id, { action: 'approve' })).status).toBe(400);
    expect((await decide(second!._id, { action: 'approve', contractualLocation: new ObjectId() })).status).toBe(400);
    expect((await decide(second!._id, { action: 'approve', contractualLocation: other })).status).toBe(400);
    const approved = await decide(second!._id, {
      action: 'approve',
      contractualLocation: other,
      type: 'FS System',
      note: 'Checked',
    });
    expect(await approved.json()).toMatchObject({ status: 'accepted_manual', acceptedLocationId: other });
    const rejected = await decide(first!._id, { action: 'reject' });
    expect(await rejected.json()).toMatchObject({ status: 'rejected', acceptedLocationId: null });
    const reopened = await decide(first!._id, { action: 'reopen' });
    expect(await reopened.json()).toMatchObject({ status: 'awaiting_review' });

    // Confirming the list again makes earlier decisions stale.
    expect((await post('/api/v1/contractual-locations/-/confirm', { contract })).status).toBe(200);
    [first, second] = await records(contract);
    expect(second).toMatchObject({ status: 'awaiting_review', decisionStale: true, acceptedLocationId: null });
    expect(first).toMatchObject({ status: 'awaiting_review', decisionStale: true });

    // Choosing an address candidate resolves an ambiguous lookup.
    const evidence = second!.geography[0]!;
    expect(evidence.status).toBe('ambiguous');
    const choose = (evidenceId: string, candidateId: string) =>
      post(`/api/v1/fs251/records/${second!._id}/geography`, { evidenceId, candidateId });
    expect((await choose(evidence.id, 'unknown')).status).toBe(400);
    expect((await choose('stale', evidence.candidates[0]!.id)).status).toBe(409);
    const chosenAddress = await choose(evidence.id, evidence.candidates[1]!.id);
    expect(chosenAddress.status).toBe(200);
    expect(((await chosenAddress.json()) as RecordRow).geography[0]).toMatchObject({
      status: 'resolved',
      selectedId: evidence.candidates[1]!.id,
      selection: 'manual',
    });

    const exported = await api.fetch(`/api/v1/fs251/export?contractId=${contract}`);
    expect(exported.status).toBe(200);
    expect(exported.headers.get('content-disposition')).toContain('FS-VISION-fs251-audit.json');
    const body = (await exported.json()) as { contract: { jobNumber: string }; records: unknown[]; files: unknown[] };
    expect(body.contract.jobNumber).toBe('FS-VISION');
    expect(body.records).toHaveLength(2);
    expect(body.files).toHaveLength(1);
  });

  it('files accepted records under their address as a site of their contractual location', async () => {
    // Premises of three supplied 2202EM24T certificates for A2.19; the building the model split off is not the site.
    const model = { method: 'PUT', headers: json, body: JSON.stringify({ model: 'qwen/vl' }) };
    expect((await api.fetch('/api/v1/fs251/vision/model', model)).status).toBe(200);
    const contract = await createContract('FS-SUBLOCATIONS');
    const infirmary = await addLocation(contract, 'A2.19', 'Pok Oi Hospital - Tin Ka Ping Infirmary');
    await addLocation(contract, 'A2.20', 'Pok Oi Hospital - except Tin Ka Ping Infirmary');
    expect((await post('/api/v1/contractual-locations/-/confirm', { contract })).status).toBe(200);

    const pages = [
      'PREMISES=Pok Oi Hospital, Tin Ka Ping Infirmary, Siu Sheung Road, Au Tau, Yuen Long, NT;BUILDING=Pok Oi Hospital, Tin Ka Ping Infirmary;SERIAL=10030810941',
      'PREMISES=Pok Oi Hospital, Tin Ka Ping Infirmary, Yau Shin Street, Au Tau, Yuen Long, NT;BUILDING=Pok Oi Hospital, Tin Ka Ping Infirmary;SERIAL=10030811158',
      'PREMISES=Pok Oi Hospital, Tin Ka Ping Infirmary, D.G. Store, Liquid Oxygen Medical Gas Room, Yau Shin Street, Yuen Long, NT;BUILDING=Pok Oi Hospital, Tin Ka Ping Infirmary, D.G. Store, Liquid Oxygen Medical Gas Room;SERIAL=10030811159;COMPLETION=20/03/2024;COMPLETION=15/03/2024',
    ];
    pagesForVision = [...pages];
    const { jobId } = await submitJob(contract, [{ bytes: fs251File(...pages), name: 'pok-oi.pdf' }], 'vision');
    await runJob(jobId!);
    const rows = await records(contract);
    expect(rows[2]).toMatchObject({ locationCode: null, locationName: null });
    // Wording alone does not accept them, so nothing is filed yet.
    expect(rows.map((row) => [row.status, row.location])).toEqual([
      ['awaiting_review', null],
      ['awaiting_review', null],
      ['awaiting_review', null],
    ]);

    const approve = async (id: string) =>
      (await (
        await post(`/api/v1/fs251/records/${id}/decision`, {
          action: 'approve',
          contractualLocation: infirmary,
          type: 'FS System',
        })
      ).json()) as RecordRow;
    const filed: RecordRow[] = [];
    for (const row of rows) filed.push(await approve(row._id));
    expect(filed.every((row) => row.location)).toBe(true);
    // saferp's address lines name the site: building, floor, room. The infirmary printed with two streets is one site
    // (a whole building); its gas store is another.
    expect(filed[0]!.location).toBe(filed[1]!.location);
    expect(new Set(filed.map((row) => row.location)).size).toBe(2);
    // As saferp's certificate list: the site's code and address, and its contractual location. Sites are coded in the
    // order they are filed: A2.19.1, A2.19.2.
    expect(filed[2]).toMatchObject({
      locationCode: 'A2.19.2',
      locationName: 'Pok Oi Hospital, Tin Ka Ping Infirmary, D.G. Store, Liquid Oxygen Medical Gas Room',
      locationContractualCode: 'A2.19',
      locationContractualName: 'Pok Oi Hospital - Tin Ka Ping Infirmary',
    });

    const groups = async () => {
      const response = await api.fetch(`/api/v1/contractual-locations/-/groups?contract=${contract}`);
      return ((await response.json()) as Groups).groups;
    };
    const [a219, a220] = await groups();
    expect(a220!.locations).toEqual([]);
    expect(
      a219!.locations
        .map((site) => [site.name, site.address.address1, site.address.address2, site.address.address3])
        .sort(([a], [b]) => (a ?? '').localeCompare(b ?? '')),
    ).toEqual([
      ['A2.19.1', 'Pok Oi Hospital, Tin Ka Ping Infirmary', 'Whole Building', null],
      ['A2.19.2', 'Pok Oi Hospital, Tin Ka Ping Infirmary', null, 'D.G. Store, Liquid Oxygen Medical Gas Room'],
    ]);
    const store = a219!.locations.find((site) => site._id === filed[2]!.location)!;
    expect(store).toMatchObject({
      type: 'FS System',
      contractualCode: 'A2.19',
      contractualName: 'Pok Oi Hospital - Tin Ka Ping Infirmary',
      inspectionFrequency: 'Annually',
      groupId: 'testGroupId',
      inspectionSystemCode: [1],
      address: {
        address1: 'Pok Oi Hospital, Tin Ka Ping Infirmary',
        address3: 'D.G. Store, Liquid Oxygen Medical Gas Room',
      },
    });

    // The overview row has what the certificate and its contractual location give: region, expiry (a year less a
    // day after the earliest Part 1 completion date) and the certificate's serial number.
    const overview = await api.fetch(`/api/v1/locations?contract=${contract}&limit=100`);
    const listed = ((await overview.json()) as SiteRow[]).find((site) => site._id === filed[2]!.location)!;
    expect(listed).toMatchObject({
      region: 'NTW',
      fs251DeadlineAt: '2025-03-14T00:00:00.000Z',
      attachments: [{ _id: filed[2]!._id, type: 'certificate', code: '10030811159' }],
    });

    // As saferp's merge, each filed certificate is stored as its site's `attachment` and `certificate`: coded by its
    // serial, numbered in its site, issued on the earliest Part 1 completion date.
    const stored = () =>
      api.db
        .collection('attachment')
        .find({ _id: { $in: filed.map((row) => new ObjectId(row._id)) } }, { sort: { code: 1 } })
        .toArray();
    expect((await stored()).map((item) => [item.code, item.links[0].location.toHexString(), item.revision])).toEqual([
      ['10030810941', filed[0]!.location, 0],
      ['10030811158', filed[1]!.location, 1],
      ['10030811159', filed[2]!.location, 0],
    ]);
    expect(await api.db.collection('attachment').findOne({ _id: new ObjectId(filed[2]!._id) })).toMatchObject({
      type: 'certificate',
      file: new ObjectId(filed[2]!.file),
      fileType: 'pdf',
      groupId: 'testGroupId',
      contract: new ObjectId(contract),
      remark: null,
    });
    expect(await api.db.collection('certificate').findOne({ attachment: new ObjectId(filed[2]!._id) })).toMatchObject({
      issuedAt: new Date('2024-03-15T00:00:00.000Z'),
      deadlineAt: new Date('2025-03-14T00:00:00.000Z'),
      issueBy: null,
      signedBy: null,
    });
    const certificates = await api.fetch(`/api/v1/locations/${filed[2]!.location}/certificates`);
    expect(
      ((await certificates.json()) as { attachment: { code: string; page: number } }[]).map((item) => item.attachment),
    ).toMatchObject([{ code: '10030811159', page: 3 }]);

    // A person corrects the rows of the filed record: no reopening, and its stored certificate follows.
    const row = {
      code: 24,
      typeOfFSI: 'Water Type F.E.',
      location: 'G/F',
      commentOnCondition: 'OK',
      completionDate: new Date('2024-02-29T00:00:00.000Z'),
      dueDate: new Date('2025-02-27T00:00:00.000Z'),
    };
    const corrected = await api.fetch(`/api/v1/fs251/records/${filed[2]!._id}`, {
      method: 'PATCH',
      headers: json,
      body: JSON.stringify({ inspectionItems: [row], defects: [] }),
    });
    expect(corrected.status).toBe(200);
    expect(await corrected.json()).toMatchObject({
      status: 'accepted_manual',
      inspectionItems: [{ code: 24, completionDate: '2024-02-29T00:00:00.000Z' }],
      corrections: [{ field: 'parts' }],
    });
    expect(await api.db.collection('certificate').findOne({ attachment: new ObjectId(filed[2]!._id) })).toMatchObject({
      inspectionItems: [row],
      issuedAt: new Date('2024-02-29T00:00:00.000Z'),
      deadlineAt: new Date('2025-02-27T00:00:00.000Z'),
    });
    // The serial still needs the record reopened.
    const locked = await api.fetch(`/api/v1/fs251/records/${filed[2]!._id}`, {
      method: 'PATCH',
      headers: json,
      body: JSON.stringify({ serial: '10030811160' }),
    });
    expect(locked.status).toBe(409);

    // Rejecting unfiles the record and removes its certificate but keeps the site; approving again files it there.
    const rejected = await post(`/api/v1/fs251/records/${filed[2]!._id}/decision`, { action: 'reject' });
    expect(await rejected.json()).toMatchObject({ status: 'rejected', location: null });
    expect((await groups())[0]!.locations).toHaveLength(2);
    expect((await stored()).map((item) => item.code)).toEqual(['10030810941', '10030811158']);
    expect(await api.db.collection('certificate').countDocuments({ attachment: new ObjectId(filed[2]!._id) })).toBe(0);
    expect((await approve(filed[2]!._id)).location).toBe(filed[2]!.location);
    expect((await stored()).map((item) => item.code)).toHaveLength(3);

    // Confirming the list again makes the decisions stale, so the records are unfiled until reviewed.
    expect((await post('/api/v1/contractual-locations/-/confirm', { contract })).status).toBe(200);
    expect((await records(contract)).map((row) => row.location)).toEqual([null, null, null]);
    expect(await stored()).toEqual([]);
  });

  it('keeps the local reading of a page whose vision reply contradicts itself, and reads the rest', async () => {
    const model = { method: 'PUT', headers: json, body: JSON.stringify({ model: 'qwen/vl' }) };
    expect((await api.fetch('/api/v1/fs251/vision/model', model)).status).toBe(200);
    const contract = await createContract('FS-CONTRADICTS');
    const pages = ['CONTRADICTS;SERIAL=10030810001', 'PREMISES=Kwai Chung Clinic;SERIAL=10030810002'];
    pagesForVision = [...pages];
    const { jobId } = await submitJob(contract, [{ bytes: fs251File(...pages), name: 'mixed.pdf' }], 'vision');
    await runJob(jobId!);
    expect(await progress(jobId!)).toMatchObject({ status: 'done', recordCount: 2 });
    const [rejected, read] = await records(contract);
    expect(rejected).toMatchObject({ serial: null, visionModel: null });
    expect(rejected!.warnings).toContain(
      'Vision reading rejected: Only the certificate page role can carry a certificate object; review source image',
    );
    expect(read).toMatchObject({ serial: '10030810002', premises: 'Kwai Chung Clinic', visionModel: 'qwen/vl' });
  });

  it('files one sublocation per address and 類別', async () => {
    const contract = await createContract('FS-TYPES');
    const store = await addLocation(contract, 'A3', 'Tuen Mun Eye Centre');
    const address = 'Tuen Mun Eye Centre - G03 Class 2.2 D.G. Store No. 1, No. 4 Tuen Lee Street, Tuen Mun, NT';
    const page = (serial: string) =>
      `CERTIFICATE OF FIRE SERVICE Name of Client LOCAL;SERIAL=${serial};CLIENT=Hospital Authority;PREMISES=${address}`;
    const serials = ['10030810011', '10030810012', '10030810013', '10030810014'];
    for (const serial of serials) {
      const { jobId } = await submitJob(contract, [{ bytes: fs251File(page(serial)), name: `${serial}.pdf` }]);
      await runJob(jobId!);
    }
    const rows = await records(contract);
    expect(rows.map((row) => row.serial)).toEqual(serials);
    const approve = async (id: string, type?: string) =>
      post(`/api/v1/fs251/records/${id}/decision`, { action: 'approve', contractualLocation: store, type });
    expect((await approve(rows[0]!._id)).status).toBe(400);

    // An earlier sublocation at the address without a 類別 is reused and takes the chosen one.
    await api.db.collection('location').insertOne({
      _id: new ObjectId(),
      contract: new ObjectId(contract),
      ...newLocationDefaults(),
      name: 'A3.1',
      type: null,
      contractualCode: 'A3',
      contractualName: 'Tuen Mun Eye Centre',
      address: { address1: address, chiAddress1: '' },
      geometry: null,
      inspectionFrequency: 'Annually',
      normalOpeningPeriods: [],
      remarks: '',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const fe = (await (await approve(rows[0]!._id, 'FE')).json()) as RecordRow;
    expect(fe).toMatchObject({ locationCode: 'A3.1', locationType: 'FE' });
    // Another 類別 at the same address is another sublocation; the same 類別 shares it.
    const system = (await (await approve(rows[1]!._id, 'FS System')).json()) as RecordRow;
    expect(system).toMatchObject({ locationCode: 'A3.2', locationType: 'FS System' });
    const renewal = (await (await approve(rows[2]!._id, 'FE')).json()) as RecordRow;
    expect(renewal).toMatchObject({ location: fe.location, locationCode: 'A3.1' });
    const other = (await (await approve(rows[3]!._id, 'Emergency Generator')).json()) as RecordRow;
    expect(other).toMatchObject({ locationCode: 'A3.3' });

    const response = await api.fetch(`/api/v1/contractual-locations/-/groups?contract=${contract}`);
    const [group] = ((await response.json()) as Groups).groups;
    // saferp's lines: the building and the store; the earlier site's whole address is rewritten into them.
    const lines = ['Tuen Mun Eye Centre', null, 'G03 Class 2.2 D.G. Store No. 1'];
    expect(
      group!.locations.map((site) => [
        site.name,
        site.type,
        site.address.address1,
        site.address.address2,
        site.address.address3,
      ]),
    ).toEqual([
      ['A3.1', 'FE', ...lines],
      ['A3.2', 'FS System', ...lines],
      ['A3.3', 'Emergency Generator', ...lines],
    ]);
  });

  it('takes decisions before the list is confirmed and files approved records', async () => {
    const contract = await createContract('FS-UNCONFIRMED');
    const store = await addLocation(contract, 'A1.1', 'Prince of Wales Hospital - D.G. Store');
    const { jobId } = await submitJob(contract, [{ bytes: fs251File('page'), name: 'a.pdf' }]);
    await runJob(jobId!);
    const [row] = await records(contract);
    expect(row).toMatchObject({ status: 'awaiting_contract_confirmation' });
    const decide = (body: unknown) => post(`/api/v1/fs251/records/${row!._id}/decision`, body);
    expect(await (await decide({ action: 'reject' })).json()).toMatchObject({ status: 'rejected', location: null });
    const approved = (await (
      await decide({ action: 'approve', contractualLocation: store, type: 'FE' })
    ).json()) as RecordRow;
    expect(approved).toMatchObject({ status: 'accepted_manual', locationCode: 'A1.1.1', locationType: 'FE' });
    expect(approved.location).not.toBeNull();
    // A later confirmation keeps it.
    expect((await post('/api/v1/contractual-locations/-/confirm', { contract })).status).toBe(200);
    expect((await records(contract))[0]).toMatchObject({ status: 'accepted_manual', location: approved.location });
    expect(
      (await post(`/api/v1/fs251/records/${new ObjectId().toHexString()}/decision`, { action: 'reject' })).status,
    ).toBe(404);
  });

  it('requires a login, and settings:update to change the vision model', async () => {
    const contract = await createContract('FS-VIEWER');
    await api.seedUser([{ role: 'viewer', scope: { kind: 'global' } }], 'viewer');
    await api.login('viewer');
    try {
      expect((await api.fetch(`/api/v1/fs251/records?contractId=${contract}`)).status).toBe(200);
      expect((await api.fetch('/api/v1/fs251/vision')).status).toBe(200);
      const model = await api.fetch('/api/v1/fs251/vision/model', {
        method: 'PUT',
        headers: json,
        body: JSON.stringify({ model: null }),
      });
      expect(model.status).toBe(403);
      api.token = undefined;
      expect((await api.fetch(`/api/v1/fs251/records?contractId=${contract}`)).status).toBe(401);
      expect((await submit(contract, [{ bytes: fs251File('x'), name: 'a.pdf' }])).status).toBe(401);
    } finally {
      await api.login();
    }
  });
});
