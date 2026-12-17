import { OUTBOX_COLLECTION } from '@erp-ocr/jobs';
import type { Fs251VisionResponse } from '@erp-ocr/schema';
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

/** The fake vision model reads `PREMISES=`, `BUILDING=`, `SERIAL=` and `CONTRADICTS` from the page text it was given. */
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
        parts: { part1AnnualInspection: empty, part2Works: empty, part3Defects: empty },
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
}

interface Groups {
  groups: { contractualLocation: { contractualCode: string }; locations: { _id: string; name: string | null }[] }[];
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
      .collection('contractualLocations')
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
    const approved = await decide(second!._id, { action: 'approve', contractualLocation: other, note: 'Checked' });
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

  it('files accepted records under sublocations of their contractual location', async () => {
    // Premises of three supplied 2202EM24T certificates for A2.19, with the building split from each address.
    const model = { method: 'PUT', headers: json, body: JSON.stringify({ model: 'qwen/vl' }) };
    expect((await api.fetch('/api/v1/fs251/vision/model', model)).status).toBe(200);
    const contract = await createContract('FS-SUBLOCATIONS');
    const infirmary = await addLocation(contract, 'A2.19', 'Pok Oi Hospital - Tin Ka Ping Infirmary');
    await addLocation(contract, 'A2.20', 'Pok Oi Hospital - except Tin Ka Ping Infirmary');
    expect((await post('/api/v1/contractual-locations/-/confirm', { contract })).status).toBe(200);

    const pages = [
      'PREMISES=Pok Oi Hospital, Tin Ka Ping Infirmary, Siu Sheung Road, Au Tau, Yuen Long, NT;BUILDING=Pok Oi Hospital, Tin Ka Ping Infirmary;SERIAL=10030810941',
      'PREMISES=Pok Oi Hospital, Tin Ka Ping Infirmary, Yau Shin Street, Au Tau, Yuen Long, NT;BUILDING=Pok Oi Hospital, Tin Ka Ping Infirmary;SERIAL=10030811158',
      'PREMISES=Pok Oi Hospital, Tin Ka Ping Infirmary, D.G. Store, Liquid Oxygen Medical Gas Room, Yau Shin Street, Yuen Long, NT;BUILDING=Pok Oi Hospital, Tin Ka Ping Infirmary, D.G. Store, Liquid Oxygen Medical Gas Room;SERIAL=10030811159',
    ];
    pagesForVision = [...pages];
    const { jobId } = await submitJob(contract, [{ bytes: fs251File(...pages), name: 'pok-oi.pdf' }], 'vision');
    await runJob(jobId!);
    const rows = await records(contract);
    expect(rows[2]).toMatchObject({ locationCode: null, sublocationName: expect.stringContaining('D.G. Store') });
    // Wording alone does not accept them, so nothing is filed yet.
    expect(rows.map((row) => [row.status, row.location])).toEqual([
      ['awaiting_review', null],
      ['awaiting_review', null],
      ['awaiting_review', null],
    ]);

    const approve = async (id: string) =>
      (await (
        await post(`/api/v1/fs251/records/${id}/decision`, { action: 'approve', contractualLocation: infirmary })
      ).json()) as RecordRow;
    const filed: RecordRow[] = [];
    for (const row of rows) filed.push(await approve(row._id));
    expect(filed.every((row) => row.location)).toBe(true);
    // The E-Gen and system certificates name the same infirmary from different streets: one site.
    expect(filed[1]!.location).toBe(filed[0]!.location);
    expect(filed[2]!.location).not.toBe(filed[0]!.location);
    // As saferp's certificate list: the site's name and address, and its contractual location.
    expect(filed[2]).toMatchObject({
      sublocationName: 'Pok Oi Hospital, Tin Ka Ping Infirmary, D.G. Store, Liquid Oxygen Medical Gas Room',
      locationCode: 'Pok Oi Hospital, Tin Ka Ping Infirmary, D.G. Store, Liquid Oxygen Medical Gas Room',
      locationName:
        'Pok Oi Hospital, Tin Ka Ping Infirmary, D.G. Store, Liquid Oxygen Medical Gas Room, Yau Shin Street, Yuen Long, NT',
      locationContractualCode: 'A2.19',
      locationContractualName: 'Pok Oi Hospital - Tin Ka Ping Infirmary',
    });

    const groups = async () => {
      const response = await api.fetch(`/api/v1/contractual-locations/-/groups?contract=${contract}`);
      return ((await response.json()) as Groups).groups;
    };
    const [a219, a220] = await groups();
    expect(a220!.locations).toEqual([]);
    expect(a219!.locations.map((site) => site.name).sort((a, b) => (a ?? '').localeCompare(b ?? ''))).toEqual([
      'Pok Oi Hospital, Tin Ka Ping Infirmary',
      'Pok Oi Hospital, Tin Ka Ping Infirmary, D.G. Store, Liquid Oxygen Medical Gas Room',
    ]);
    const store = a219!.locations.find((site) => site._id === filed[2]!.location)!;
    expect(store).toMatchObject({
      type: null,
      contractualCode: 'A2.19',
      contractualName: 'Pok Oi Hospital - Tin Ka Ping Infirmary',
      inspectionFrequency: 'Annually',
      address: {
        address1:
          'Pok Oi Hospital, Tin Ka Ping Infirmary, D.G. Store, Liquid Oxygen Medical Gas Room, Yau Shin Street, Yuen Long, NT',
      },
    });

    // Rejecting unfiles the record but keeps the site; approving again files it there.
    const rejected = await post(`/api/v1/fs251/records/${filed[2]!._id}/decision`, { action: 'reject' });
    expect(await rejected.json()).toMatchObject({ status: 'rejected', location: null });
    expect((await groups())[0]!.locations).toHaveLength(2);
    expect((await approve(filed[2]!._id)).location).toBe(filed[2]!.location);

    // Confirming the list again makes the decisions stale, so the records are unfiled until reviewed.
    expect((await post('/api/v1/contractual-locations/-/confirm', { contract })).status).toBe(200);
    expect((await records(contract)).map((row) => row.location)).toEqual([null, null, null]);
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

  it('refuses decisions before the list is confirmed', async () => {
    const contract = await createContract('FS-UNCONFIRMED');
    const { jobId } = await submitJob(contract, [{ bytes: fs251File('page'), name: 'a.pdf' }]);
    await runJob(jobId!);
    const [row] = await records(contract);
    expect((await post(`/api/v1/fs251/records/${row!._id}/decision`, { action: 'reject' })).status).toBe(409);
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
