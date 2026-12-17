import type { ContractualLocation, Fs251RecordResult } from '@erp-ocr/schema';
import { ObjectId } from 'bson';
import { describe, expect, it } from 'vitest';

import { certificateRows, filterCertificateRows } from '../src/app/fs251Document/rows';

const contract = new ObjectId();
const L1 = new ObjectId();
const L2 = new ObjectId();

function location(_id: ObjectId, contractualCode: string, contractualName: string): ContractualLocation {
  return {
    _id,
    contract,
    contractualCode,
    contractualName,
    address: {},
    region: 'HK',
    mailTo: [],
    mailCc: [],
  } as unknown as ContractualLocation;
}

function record(id: string, overrides: Partial<Fs251RecordResult>): Fs251RecordResult {
  return {
    _id: new ObjectId(),
    fileName: 'b.pdf',
    page: 1,
    serial: '1001',
    premises: 'Pok Oi Hospital',
    superseded: false,
    acceptedLocationId: L1,
    locationCode: null,
    locationName: null,
    locationContractualCode: null,
    locationContractualName: null,
    ...overrides,
    key: id,
  } as Fs251RecordResult;
}

describe('certificate rows', () => {
  const locations = [location(L1, 'A-01', 'Pok Oi Hospital'), location(L2, 'B-02', 'Tin Shui Wai Hospital')];
  const records = [
    record('r2', { page: 2, serial: '2002', acceptedLocationId: null }),
    record('r1', {
      locationCode: 'Pok Oi Hospital, D.G. Store',
      locationName: 'Pok Oi Hospital, D.G. Store, Yau Shin Street',
      locationContractualCode: 'A-01',
      locationContractualName: 'Pok Oi Hospital',
    }),
    record('r3', { fileName: 'a.pdf', serial: '3003', superseded: true, acceptedLocationId: null }),
  ];
  const rows = certificateRows(records, locations);

  it('orders by file and page, files records under locations and marks predecessors', () => {
    expect(rows.map((row) => row.record.key)).toEqual(['r3', 'r1', 'r2']);
    expect(rows.map((row) => row.location?.contractualCode)).toEqual([undefined, 'A-01', undefined]);
    expect(rows.map((row) => row.predecessor)).toEqual([true, false, false]);
  });

  it('filters like the dashboard search', () => {
    const keys = (filter: Parameters<typeof filterCertificateRows>[1]) =>
      filterCertificateRows(rows, filter).map((row) => row.record.key);
    expect(keys({ certificateNo: '200' })).toEqual(['r2']);
    expect(keys({ locationName: 'pok oi' })).toEqual(['r3', 'r1', 'r2']);
    expect(keys({ contractualCode: 'a-0' })).toEqual(['r1']);
    // The site's name and address are searched too.
    expect(keys({ locationName: 'd.g. store' })).toEqual(['r1']);
    expect(keys({ predecessorOnly: true })).toEqual(['r3']);
  });
});
