import { OUTBOX_COLLECTION } from '@erp-ocr/jobs';
import { container } from '@jig-software/mini-di';
import { ObjectId } from 'bson';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TenderExtractionHandler } from '../../src/jobs/tenderExtraction';
import { HEALTH_VENUE_TENDER, PLAIN_PDF } from '../fixtures/tenderPdf';
import { prepareTestApi, type TestApi } from './testApi';

let api: TestApi;
const json = { 'content-type': 'application/json' };

interface Upload {
  bytes: Uint8Array<ArrayBuffer>;
  name?: string;
  type?: string;
}

interface DraftRow {
  _id: string;
  contractNumber: string;
  contractualCode: string;
  contractualName: string;
  region: string;
  district: string | null;
  sourcePage: string;
  sourceFile: string;
  rawData: Record<string, unknown>;
}

const submit = (contractId: string, files: Upload[]) => {
  const form = new FormData();
  form.set('contractId', contractId);
  for (const { bytes, name = 'tender.pdf', type = 'application/pdf' } of files) {
    form.append('file', new Blob([bytes], { type }), name);
  }
  return api.fetch('/api/v1/tender/jobs', { method: 'POST', body: form });
};

const submitJob = async (contractId: string, files: Upload[]) => {
  const response = await submit(contractId, files);
  expect(response.status).toBe(202);
  return ((await response.json()) as { jobId: string }).jobId;
};

const createContract = async (jobNumber: string) => {
  const response = await api.fetch('/api/v1/service-contracts', {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ jobNumber, name: `${jobNumber} name` }),
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as { _id: string })._id;
};

const runJob = async (jobId: string) =>
  (await container.resolve(TenderExtractionHandler)).run(jobId, { signal: new AbortController().signal });

const progress = async (jobId: string) =>
  (await (await api.fetch(`/api/v1/tender/jobs/${jobId}/progress`)).json()) as Record<string, unknown>;

const drafts = async (jobId: string) => {
  const response = await api.fetch(`/api/v1/tender/jobs/${jobId}/draft-locations`);
  expect(response.status).toBe(200);
  return ((await response.json()) as { locations: DraftRow[] }).locations;
};

const post = (path: string, body?: unknown) =>
  api.fetch(path, { method: 'POST', ...(body !== undefined && { headers: json, body: JSON.stringify(body) }) });

beforeAll(async () => {
  api = await prepareTestApi({}, [TenderExtractionHandler]);
  await api.start();
  await api.seedUser();
  await api.login();
});

afterAll(async () => {
  await api?.close();
});

describe('service contracts', () => {
  it('creates, lists, reads and rejects a duplicate job number', async () => {
    const id = await createContract('SC-LIST');
    const list = await api.fetch('/api/v1/service-contracts');
    expect(list.status).toBe(200);
    expect(await list.json()).toContainEqual(
      expect.objectContaining({ _id: id, jobNumber: 'SC-LIST', locationsConfirmedAt: null }),
    );
    const one = await api.fetch(`/api/v1/service-contracts/${id}`);
    expect(await one.json()).toMatchObject({ _id: id, name: 'SC-LIST name', groupId: 'testGroupId' });
    // Stored in saferp's key order.
    const stored = await api.db.collection('serviceContract').findOne({ _id: new ObjectId(id) });
    expect(Object.keys(stored!)).toEqual([
      '_id',
      'name',
      'groupId',
      'jobNumber',
      'locationsConfirmedAt',
      'createdAt',
      'updatedAt',
    ]);
    expect((await api.fetch(`/api/v1/service-contracts/${new ObjectId().toHexString()}`)).status).toBe(404);

    const duplicate = await api.fetch('/api/v1/service-contracts', {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ jobNumber: ' SC-LIST ', name: 'Again' }),
    });
    expect(duplicate.status).toBe(409);
  });

  it('refuses to confirm a contract without adopted locations', async () => {
    const id = await createContract('SC-EMPTY');
    expect((await post('/api/v1/contractual-locations/-/confirm', { contract: id })).status).toBe(400);
  });
});

describe('tender extraction', () => {
  it('stores the PDFs, queues extraction, then adopts and confirms the drafts', async () => {
    const contract = await createContract('SC-TENDER');
    const jobId = await submitJob(contract, [
      { bytes: PLAIN_PDF, name: 'cover.pdf' },
      { bytes: HEALTH_VENUE_TENDER, name: 'schedule.pdf' },
    ]);
    expect(await progress(jobId)).toMatchObject({
      contractId: contract,
      jobId,
      status: 'queued',
      documentName: 'cover.pdf, schedule.pdf',
    });
    expect(await api.db.collection(OUTBOX_COLLECTION).countDocuments()).toBe(1);
    expect(await api.db.collection('userFile.bucket.files').countDocuments()).toBe(2);
    const inProgress = await api.fetch(`/api/v1/tender/jobs?type=in-progress&contractId=${contract}`);
    expect(((await inProgress.json()) as unknown[]).length).toBe(1);

    await runJob(jobId);
    const done = await progress(jobId);
    // Pages are numbered across the files in upload order; the schedule PDF holds combined pages 2 and 3.
    expect(done).toMatchObject({ status: 'done', result: { locationCount: 4, selectedPages: [2, 3] } });
    const [, scheduleFile] = done.files as string[];
    const doneList = await api.fetch(`/api/v1/tender/jobs?type=done&contractId=${contract}`);
    expect(((await doneList.json()) as { jobId: string }[]).map((job) => job.jobId)).toEqual([jobId]);

    const source = await api.fetch(`/api/v1/user-files/${scheduleFile}/content`);
    expect(source.status).toBe(200);
    expect(source.headers.get('content-type')).toBe('application/pdf');
    expect(new Uint8Array(await source.arrayBuffer())).toEqual(HEALTH_VENUE_TENDER);

    const rows = await drafts(jobId);
    expect(rows.map((d) => [d.contractualCode, d.region, d.sourcePage, d.sourceFile])).toEqual([
      ['A1.1', 'NTE', '1', scheduleFile],
      ['A1.2', 'NTE', '1', scheduleFile],
      ['A2.1', 'NTW', '1', scheduleFile],
      ['A2.2', 'NTW', '2', scheduleFile],
    ]);
    expect(rows[0]).toMatchObject({
      contractNumber: 'SC-TENDER',
      rawData: { itemNumber: 'A1.1', nameOfVenue: 'Kwai Chung Clinic', sourcePage: '1' },
    });

    // Running the job again leaves its finished drafts unchanged.
    await runJob(jobId);
    expect(await api.db.collection('draftContractualLocation').countDocuments({ ocrJobId: jobId })).toBe(4);

    // Drafts start without an address; corrections change editable fields only.
    expect(rows[0]).toMatchObject({ address: { address1: '', chiAddress1: '' }, geometry: null, geoScore: null });
    const address = { address1: '1 Kwai Chung Road', chiAddress1: '葵涌道1號', chiAddress2: '地下' };
    const geometry = { type: 'Point', coordinates: [114.13, 22.36] };
    const patched = await api.fetch(`/api/v1/tender/jobs/${jobId}/draft-locations`, {
      method: 'PATCH',
      headers: json,
      body: JSON.stringify({
        locations: [
          {
            ...rows[0],
            district: 'Kwai Tsing',
            contractualName: 'Renamed',
            address,
            geometry,
            geoScore: 99,
            sourcePage: '9',
          },
        ],
      }),
    });
    expect(patched.status).toBe(200);
    expect(((await patched.json()) as { locations: DraftRow[] }).locations[0]).toMatchObject({
      district: 'Kwai Tsing',
      contractualName: 'Renamed',
      address,
      geometry,
      geoScore: null,
      sourcePage: '1',
    });
    const foreign = await api.fetch(`/api/v1/tender/jobs/${jobId}/draft-locations`, {
      method: 'PATCH',
      headers: json,
      body: JSON.stringify({ locations: [{ ...rows[0], _id: new ObjectId().toHexString() }] }),
    });
    expect(foreign.status).toBe(404);

    const adopted = await post(`/api/v1/tender/jobs/${jobId}/adopt`);
    expect(adopted.status).toBe(200);
    const adoptedRows = ((await adopted.json()) as { locations: Record<string, unknown>[] }).locations;
    expect(adoptedRows).toHaveLength(4);
    expect(adoptedRows[0]).toMatchObject({ contractualName: 'Renamed', address, geometry });
    // As in saferp, district stays on the draft: a contractual location has none.
    expect(adoptedRows[0]).not.toHaveProperty('district');
    expect(await progress(jobId)).toMatchObject({ adoptedAt: expect.any(String) });

    const confirmed = await post('/api/v1/contractual-locations/-/confirm', { contract });
    expect(confirmed.status).toBe(200);
    expect(await confirmed.json()).toEqual({ success: true });
    const [confirmedContract] = await api.db.collection('serviceContract').find({ jobNumber: 'SC-TENDER' }).toArray();
    expect(confirmedContract.locationsConfirmedAt).not.toBeNull();

    // Adopting again replaces the list and clears the confirmation.
    await post(`/api/v1/tender/jobs/${jobId}/adopt`);
    const locations = await api.fetch(`/api/v1/contractual-locations?contract=${contract}`);
    expect(((await locations.json()) as unknown[]).length).toBe(4);
    const [stored] = await api.db.collection('serviceContract').find({ jobNumber: 'SC-TENDER' }).toArray();
    expect(stored.locationsConfirmedAt).toBeNull();

    // Deleting the job removes its drafts and uploads but keeps the adopted locations.
    const deleted = await api.fetch(`/api/v1/tender/jobs/${jobId}/progress`, { method: 'DELETE' });
    expect(await deleted.json()).toEqual({ success: true });
    expect((await api.fetch(`/api/v1/tender/jobs/${jobId}/progress`)).status).toBe(404);
    expect(await api.db.collection('draftContractualLocation').countDocuments({ ocrJobId: jobId })).toBe(0);
    expect(await api.db.collection('userFile.bucket.files').countDocuments()).toBe(0);
    expect(await api.db.collection('contractualLocation').countDocuments()).toBe(4);
  });

  it('finishes without drafts when no schedule is found, and refuses to adopt it', async () => {
    const contract = await createContract('SC-PLAIN');
    const jobId = await submitJob(contract, [{ bytes: PLAIN_PDF }]);
    await runJob(jobId);
    expect(await progress(jobId)).toMatchObject({ result: { status: 'action_required', locationCount: 0 } });
    expect((await post(`/api/v1/tender/jobs/${jobId}/adopt`)).status).toBe(400);
  });

  it('marks an unreadable PDF as failed, lists it as in progress and lets it be resumed once', async () => {
    const contract = await createContract('SC-BROKEN');
    const broken = new TextEncoder().encode('%PDF-1.4\nthis is not a real document');
    const jobId = await submitJob(contract, [{ bytes: broken }]);
    expect((await post(`/api/v1/tender/jobs/${jobId}/adopt`)).status).toBe(409);
    await runJob(jobId);
    const failed = await progress(jobId);
    expect(failed.status).toBe('failed');
    expect(failed.errorMessage).toBeTruthy();
    const inProgress = await api.fetch(`/api/v1/tender/jobs?type=in-progress&contractId=${contract}`);
    expect(((await inProgress.json()) as { jobId: string }[]).map((job) => job.jobId)).toEqual([jobId]);

    const resumed = await post(`/api/v1/tender/jobs/${jobId}/resume`);
    expect(resumed.status).toBe(202);
    expect(await resumed.json()).toMatchObject({ status: 'queued', errorMessage: null });
    expect((await post(`/api/v1/tender/jobs/${jobId}/resume`)).status).toBe(409);
  });

  it('rejects missing or non-PDF files and unknown contracts or jobs', async () => {
    const contract = await createContract('SC-REJECT');
    const notPdf = await submit(contract, [{ bytes: new TextEncoder().encode('hello'), name: 'notes.txt' }]);
    expect(notPdf.status).toBe(400);
    expect((await submit(contract, [])).status).toBe(400);
    expect((await submit(new ObjectId().toHexString(), [{ bytes: HEALTH_VENUE_TENDER }])).status).toBe(404);
    expect((await api.fetch('/api/v1/tender/jobs/unknown/progress')).status).toBe(404);
    expect((await api.fetch('/api/v1/tender/jobs/unknown/progress', { method: 'DELETE' })).status).toBe(404);
    expect((await api.fetch(`/api/v1/contractual-locations?contract=${new ObjectId().toHexString()}`)).status).toBe(
      404,
    );
    expect((await api.fetch(`/api/v1/user-files/${new ObjectId().toHexString()}/content`)).status).toBe(404);
  });

  it('requires a login, not a role', async () => {
    const contract = await createContract('SC-VIEWER');
    await api.seedUser([{ role: 'viewer', scope: { kind: 'global' } }], 'viewer');
    await api.login('viewer');
    try {
      expect((await api.fetch('/api/v1/service-contracts')).status).toBe(200);
      expect((await api.fetch(`/api/v1/contractual-locations?contract=${contract}`)).status).toBe(200);
      await createContract('SC-VIEWER-CREATED');
      api.token = undefined;
      expect((await api.fetch('/api/v1/service-contracts')).status).toBe(401);
      expect((await submit(contract, [{ bytes: HEALTH_VENUE_TENDER }])).status).toBe(401);
      expect((await post('/api/v1/contractual-locations/-/confirm', { contract })).status).toBe(401);
    } finally {
      await api.login();
    }
  });
});
