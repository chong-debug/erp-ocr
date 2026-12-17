import type { ContractualLocation, Fs251RecordResult } from '@erp-ocr/schema';

/**
 * One FS251 certificate, the counterpart of the dashboard's certificate attachment. An FS251 record stands in for the
 * attachment: it is filed under a site (`record.locationCode` is the site's name, `record.locationName` its address)
 * of the contractual location it was accepted for.
 */
export interface Fs251CertificateRow {
  record: Fs251RecordResult;
  /** The contractual location the record was accepted for. */
  location: ContractualLocation | undefined;
  /** A record from a file that a newer upload replaced, like the dashboard's predecessor attachment. */
  predecessor: boolean;
}

/** Every FS251 record of the contract with the location it is filed under, ordered by file name then page. */
export function certificateRows(
  records: readonly Fs251RecordResult[],
  locations: readonly ContractualLocation[],
): Fs251CertificateRow[] {
  const byId = new Map(locations.map((location) => [location._id.toHexString(), location]));
  return records
    .map((record): Fs251CertificateRow => ({
      record,
      location: record.acceptedLocationId ? byId.get(record.acceptedLocationId.toHexString()) : undefined,
      predecessor: record.superseded,
    }))
    .sort((a, b) => a.record.fileName.localeCompare(b.record.fileName) || a.record.page - b.record.page);
}

/** The dashboard's FS251 search: quick search by certificate and location name, advanced by contractual code. */
export interface Fs251CertificateFilter {
  certificateNo?: string;
  locationName?: string;
  contractualCode?: string;
  /** As in the dashboard, set means predecessors only; unset shows every record. */
  predecessorOnly?: boolean;
}

const contains = (value: string | null | undefined, term: string) =>
  (value ?? '').toLocaleLowerCase().includes(term.toLocaleLowerCase());

/**
 * A location name matches the site's name or address, the filed contractual location, or the premises read from the
 * certificate.
 */
export function filterCertificateRows(
  rows: readonly Fs251CertificateRow[],
  filter: Fs251CertificateFilter,
): Fs251CertificateRow[] {
  const { certificateNo, locationName, contractualCode, predecessorOnly } = filter;
  return rows.filter(
    (row) =>
      (!certificateNo || contains(row.record.serial, certificateNo)) &&
      (!locationName ||
        contains(row.record.locationCode, locationName) ||
        contains(row.record.locationName, locationName) ||
        contains(row.location?.contractualName, locationName) ||
        contains(row.record.premises, locationName)) &&
      (!contractualCode ||
        contains(row.record.locationContractualCode ?? row.location?.contractualCode, contractualCode)) &&
      (!predecessorOnly || row.predecessor),
  );
}
