import { newLocationDefaults } from '@erp-ocr/schema';
import { ObjectId } from 'bson';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { prepareTestApi, type TestApi } from './testApi';

let api: TestApi;
const json = { 'content-type': 'application/json' };

const send = (method: string, path: string, body?: unknown) =>
  api.fetch(path, { method, ...(body !== undefined && { headers: json, body: JSON.stringify(body) }) });

const read = async <T>(path: string) => {
  const response = await api.fetch(path);
  expect(response.status).toBe(200);
  return (await response.json()) as T;
};

const createContract = async (jobNumber: string) => {
  const response = await send('POST', '/api/v1/service-contracts', { jobNumber, name: `${jobNumber} name` });
  expect(response.status).toBe(201);
  return ((await response.json()) as { _id: string })._id;
};

const addContractualLocation = async (
  contract: string,
  contractualCode: string,
  contractualName: string,
  region = 'NTE',
) => {
  const response = await send('POST', '/api/v1/contractual-locations', {
    contract,
    contractualCode,
    contractualName,
    region,
    department: 'DH',
    address: { address1: `${contractualName} Road`, chiAddress1: `${contractualName}道` },
  });
  expect(response.status).toBe(201);
  return (await response.json()) as { _id: string; [field: string]: unknown };
};

const addLocation = async (
  contract: string,
  contractualCode: string,
  name: string,
  extra: Record<string, unknown> = {},
) => {
  const response = await send('POST', '/api/v1/locations', {
    contract,
    contractualCode,
    name,
    type: 'FE',
    address: { address1: `${name} Street`, chiAddress1: `${name}街` },
    ...extra,
  });
  expect(response.status).toBe(201);
  return (await response.json()) as Record<string, unknown>;
};

interface Groups {
  totalGroups: number;
  groups: { contractualLocation: { contractualCode: string }; locationCount: number; locations: { name: string }[] }[];
}

beforeAll(async () => {
  api = await prepareTestApi();
  await api.start();
  await api.seedUser();
  await api.login();
});

afterAll(async () => {
  await api?.close();
});

describe('contractual locations', () => {
  it('adds locations by hand, clears confirmation and refuses a duplicate code', async () => {
    const contract = await createContract('SC-CL-ADD');
    const created = await addContractualLocation(contract, 'A1', 'Clinic');
    expect(created).toMatchObject({ contractualCode: 'A1', groupId: 'testGroupId', mailTo: [], mailCc: [] });
    // Stored as saferp stores a contractual location, with no tender provenance.
    const raw = (await api.db.collection('contractualLocations').findOne({ _id: new ObjectId(created._id) }))!;
    expect(Object.keys(raw)).toEqual([
      '_id',
      'groupId',
      'contract',
      'serviceReport',
      'contractualCode',
      'contractualName',
      'department',
      'address',
      'addressRecord',
      'region',
      'geometry',
      'mailTo',
      'mailCc',
      'defaultEmergencyCallTeam',
      'defaultInspectionTeam',
      'createdAt',
      'updatedAt',
    ]);
    expect((await send('POST', '/api/v1/contractual-locations/-/confirm', { contract })).status).toBe(200);

    await addContractualLocation(contract, 'A2', 'Library');
    const [stored] = await api.db.collection('serviceContracts').find({ jobNumber: 'SC-CL-ADD' }).toArray();
    expect(stored.locationsConfirmedAt).toBeNull();

    const duplicate = await send('POST', '/api/v1/contractual-locations', {
      contract,
      contractualCode: 'A1',
      contractualName: 'Again',
      region: 'NTE',
      address: { address1: '', chiAddress1: '' },
    });
    expect(duplicate.status).toBe(409);
    const unknownContract = await send('POST', '/api/v1/contractual-locations', {
      contract: new ObjectId().toHexString(),
      contractualCode: 'A1',
      contractualName: 'Nowhere',
      region: 'NTE',
      address: { address1: '', chiAddress1: '' },
    });
    expect(unknownContract.status).toBe(404);
  });

  it('corrects editable fields and keeps the code', async () => {
    const contract = await createContract('SC-CL-PATCH');
    const { _id } = await addContractualLocation(contract, 'B1', 'Pool');
    const patched = await send('PATCH', `/api/v1/contractual-locations/${_id}`, {
      region: 'KLN',
      department: 'LCSD',
      address: { address1: '2 Pool Road', chiAddress1: '泳池道2號' },
      // Recipients are saferp contact IDs, which erp-ocr does not have: printed emails are not taken.
      mailTo: ['manager@example.com'],
    });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({
      contractualCode: 'B1',
      region: 'KLN',
      department: 'LCSD',
      address: { address1: '2 Pool Road', address2: null },
      mailTo: [],
      mailCc: [],
    });
    expect((await send('PATCH', `/api/v1/contractual-locations/${new ObjectId().toHexString()}`, {})).status).toBe(404);
  });

  it('groups sites under their contractual location, with search, sort and paging', async () => {
    const contract = await createContract('SC-CL-GROUPS');
    await addContractualLocation(contract, 'C1', 'Alpha Clinic');
    await addContractualLocation(contract, 'C2', 'Beta Library', 'KLN');
    await addContractualLocation(contract, 'C3', 'Gamma Pool');
    await addLocation(contract, 'C2', 'Beta East');
    await addLocation(contract, 'C2', 'Beta West');
    await addLocation(contract, 'C1', 'Alpha Main');
    // Another contract's site with the same code stays out of this contract's groups.
    const other = await createContract('SC-CL-OTHER');
    await addContractualLocation(other, 'C2', 'Elsewhere');
    await addLocation(other, 'C2', 'Elsewhere Site');

    const base = `/api/v1/contractual-locations/-/groups?contract=${contract}`;
    const all = await read<Groups>(base);
    expect(all.totalGroups).toBe(3);
    expect(all.groups.map((g) => [g.contractualLocation.contractualCode, g.locationCount])).toEqual([
      ['C1', 1],
      ['C2', 2],
      ['C3', 0],
    ]);
    expect(all.groups[1].locations.map((l) => l.name)).toEqual(['Beta East', 'Beta West']);

    const byCount = await read<Groups>(`${base}&sort=-locationCount&limit=2`);
    expect(byCount.totalGroups).toBe(3);
    expect(byCount.groups.map((g) => g.contractualLocation.contractualCode)).toEqual(['C2', 'C1']);
    const secondPage = await read<Groups>(`${base}&skip=2&limit=2`);
    expect(secondPage.groups.map((g) => g.contractualLocation.contractualCode)).toEqual(['C3']);

    // Quick search covers the region and address; field filters match parts of the name or code.
    const quick = await read<Groups>(`${base}&quickSearch=kln`);
    expect(quick.groups.map((g) => g.contractualLocation.contractualCode)).toEqual(['C2']);
    const byAddress = await read<Groups>(`${base}&quickSearch=${encodeURIComponent('Gamma Pool道')}`);
    expect(byAddress.totalGroups).toBe(1);
    const byName = await read<Groups>(`${base}&contractualName=clinic`);
    expect(byName.groups.map((g) => g.contractualLocation.contractualCode)).toEqual(['C1']);
    const literal = await read<Groups>(`${base}&contractualCode=${encodeURIComponent('C.')}`);
    expect(literal.totalGroups).toBe(0);
  });
});

describe('locations', () => {
  it('files a site under a contractual location and copies its name and region', async () => {
    const contract = await createContract('SC-LOC-ADD');
    await addContractualLocation(contract, 'D1', 'Depot', 'NTW');
    const site = await addLocation(contract, 'D1', 'Depot Store', {
      remarks: 'Back door',
      division: 'Estate Management',
      inspectionFrequency: 'Annually',
      normalOpeningPeriods: [{ dayOfWeek: 1, from: 540, to: 1080 }],
    });
    expect(site).toMatchObject({
      contractualCode: 'D1',
      contractualName: 'Depot',
      region: 'NTW',
      remarks: 'Back door',
      division: 'Estate Management',
      inspectionFrequency: 'Annually',
      normalOpeningPeriods: [{ dayOfWeek: 1, from: 540, to: 1080 }],
    });
    const plain = await addLocation(contract, 'D1', 'Depot Yard');
    expect(plain.normalOpeningPeriods).toEqual([]);

    const reversedHours = await send('POST', '/api/v1/locations', {
      contract,
      contractualCode: 'D1',
      name: 'Backwards',
      type: 'FE',
      address: { address1: '', chiAddress1: '' },
      normalOpeningPeriods: [{ dayOfWeek: 2, from: 1080, to: 540 }],
    });
    expect(reversedHours.status).toBe(400);

    const orphan = await send('POST', '/api/v1/locations', {
      contract,
      contractualCode: 'NOPE',
      name: 'Lost',
      type: null,
      address: { address1: '', chiAddress1: '' },
    });
    expect(orphan.status).toBe(404);
  });

  it('fills what a site lacks from its contractual location', async () => {
    const contract = await createContract('SC-LOC-INHERIT');
    await addContractualLocation(contract, 'G1', 'Garden', 'KLN');
    // A new site takes the division (部門) and Chinese address it was not given.
    const created = await addLocation(contract, 'G1', 'Garden Shed', {
      address: { address1: 'Garden Shed', chiAddress1: '' },
    });
    expect(created).toMatchObject({ region: 'KLN', division: 'DH', address: { chiAddress1: 'Garden道' } });
    // Stored as saferp stores a location: its fields in its order, empty ones as null.
    const raw = (await api.db.collection('locations').findOne({ _id: new ObjectId(created['_id'] as string) }))!;
    expect(Object.keys(raw)).toEqual([
      '_id',
      'contract',
      'groupId',
      'name',
      'type',
      'contractualName',
      'contractualCode',
      'description',
      'remarks',
      'organization',
      'division',
      'region',
      'address',
      'addressRecord',
      'geometry',
      'inspectionFrequency',
      'inspectionSystemCode',
      'normalOpeningPeriods',
      'closingPeriods',
      'inspectionOpeningPeriods',
      'contacts',
      'defaultInspectionTeam',
      'defaultEmergencyCallTeam',
      'extraFields',
      'assignedAt',
      'fs251DeadlineAt',
      'createdAt',
      'updatedAt',
    ]);
    expect(raw).toMatchObject({ groupId: 'testGroupId', organization: null, contacts: null, assignedAt: null });
    expect(Object.keys(raw['address'] as object)).toEqual([
      'address1',
      'address2',
      'address3',
      'chiAddress1',
      'chiAddress2',
      'chiAddress3',
    ]);

    // A site stored without them, as filed before this rule, is listed with them; its own values win.
    const now = new Date();
    const stored = (name: string, fields: object) => ({
      ...newLocationDefaults(),
      _id: new ObjectId(),
      contract: new ObjectId(contract),
      name,
      type: null,
      contractualCode: 'G1',
      contractualName: 'Garden',
      address: { address1: name, chiAddress1: '' },
      normalOpeningPeriods: [],
      remarks: '',
      createdAt: now,
      updatedAt: now,
      ...fields,
    });
    await api.db
      .collection('locations')
      .insertMany([
        stored('Garden Pond', {}),
        stored('Garden Gate', { region: 'NTW', division: 'Parks', address: { address1: 'Gate', chiAddress1: '閘' } }),
      ]);
    const listed = await read<{ name: string; region: string; division: string; address: { chiAddress1: string } }[]>(
      `/api/v1/locations?contract=${contract}&sort=name`,
    );
    const fields = (rows: typeof listed) =>
      rows.map((site) => [site.name, site.region, site.division, site.address.chiAddress1]);
    expect(fields(listed)).toEqual([
      ['Garden Gate', 'NTW', 'Parks', '閘'],
      ['Garden Pond', 'KLN', 'DH', 'Garden道'],
      ['Garden Shed', 'KLN', 'DH', 'Garden道'],
    ]);
    const { groups } = await read<{ groups: { locations: typeof listed }[] }>(
      `/api/v1/contractual-locations/-/groups?contract=${contract}`,
    );
    expect(fields(groups[0]!.locations)).toEqual(fields(listed));

    // Saving the contractual location stores what its sites lack on the sites themselves.
    const [parent] = await read<{ _id: string }[]>(`/api/v1/contractual-locations?contract=${contract}`);
    expect((await send('PATCH', `/api/v1/contractual-locations/${parent!._id}`, { region: 'KLN' })).status).toBe(200);
    const pond = (await api.db.collection('locations').findOne({ name: 'Garden Pond' }))!;
    expect(pond).toMatchObject({ region: 'KLN', division: 'DH', address: { chiAddress1: 'Garden道' } });
  });

  it('lists and counts sites with filters, sort and paging', async () => {
    const contract = await createContract('SC-LOC-LIST');
    await addContractualLocation(contract, 'E1', 'Estate');
    await addContractualLocation(contract, 'E2', 'Hospital');
    const soon = new Date(Date.now() + 10 * 86_400_000).toISOString();
    const late = new Date(Date.now() + 200 * 86_400_000).toISOString();
    await addLocation(contract, 'E1', 'Block A', { fs251DeadlineAt: soon });
    await addLocation(contract, 'E1', 'Block B', { type: 'FS System', fs251DeadlineAt: late });
    await addLocation(contract, 'E2', 'Ward 1', {
      address: { address1: 'Hill Road', chiAddress1: '山道', chiAddress2: '一樓' },
    });

    const base = `/api/v1/locations?contract=${contract}`;
    const names = async (query = '') => (await read<{ name: string }[]>(`${base}${query}`)).map((l) => l.name);
    const count = (query = '') => read<number>(`/api/v1/locations/-/count?contract=${contract}${query}`);

    expect(await names()).toEqual(['Block A', 'Block B', 'Ward 1']);
    expect(await count()).toBe(3);
    expect(await names('&sort=-name&limit=2')).toEqual(['Ward 1', 'Block B']);
    expect(await names('&skip=2')).toEqual(['Ward 1']);
    expect(await names('&quickSearch=hospital')).toEqual(['Ward 1']);
    expect(await names(`&type=${encodeURIComponent('FS System')}`)).toEqual(['Block B']);
    expect(await names('&contractualCode=E1&name=a')).toEqual(['Block A']);
    expect(await names('&address=hill')).toEqual(['Ward 1']);
    expect(await names(`&chiAddress=${encodeURIComponent('一樓')}`)).toEqual(['Ward 1']);
    const until = new Date(Date.now() + 30 * 86_400_000).toISOString();
    expect(await names(`&fs251DeadlineAtTo=${until}`)).toEqual(['Block A']);
    expect(await count(`&fs251DeadlineAtFrom=${until}`)).toBe(1);
    expect((await api.fetch(`/api/v1/locations?contract=${new ObjectId().toHexString()}`)).status).toBe(404);
  });

  it('requires a login, not a role', async () => {
    const contract = await createContract('SC-LOC-VIEWER');
    const { _id } = await addContractualLocation(contract, 'F1', 'Fort');
    await api.seedUser([{ role: 'viewer', scope: { kind: 'global' } }], 'loc-viewer');
    await api.login('loc-viewer');
    try {
      expect((await api.fetch(`/api/v1/contractual-locations/-/groups?contract=${contract}`)).status).toBe(200);
      expect((await api.fetch(`/api/v1/locations?contract=${contract}`)).status).toBe(200);
      expect((await api.fetch(`/api/v1/locations/-/count?contract=${contract}`)).status).toBe(200);
      expect((await send('PATCH', `/api/v1/contractual-locations/${_id}`, { region: 'X' })).status).toBe(200);
      api.token = undefined;
      expect((await api.fetch(`/api/v1/locations?contract=${contract}`)).status).toBe(401);
      expect((await send('PATCH', `/api/v1/contractual-locations/${_id}`, { region: 'Y' })).status).toBe(401);
      const site = await send('POST', '/api/v1/locations', {
        contract,
        contractualCode: 'F1',
        name: 'Denied',
        type: null,
        address: { address1: '', chiAddress1: '' },
      });
      expect(site.status).toBe(401);
    } finally {
      await api.login();
    }
  });
});
