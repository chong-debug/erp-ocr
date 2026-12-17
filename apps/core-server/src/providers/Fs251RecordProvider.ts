import {
  ContractualLocationRepository,
  Fs251JobProgressRepository,
  Fs251RecordRepository,
  LocationRepository,
} from '@erp-ocr/db/core';
import { badRequest, conflict, notFound } from '@erp-ocr/http';
import type {
  ContractualLocation,
  Fs251DecisionAction,
  Fs251Record,
  Fs251RecordResult,
  Fs251RecordStatus,
  Geometry,
  Location,
  ServiceContract,
  UserFile,
} from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';
import { ObjectId } from 'bson';

import { resolvedPoints } from '../fs251/geography';
import { matchRecord } from '../fs251/matching';
import { findSameSite, sublocationName } from '../fs251/sublocation';
import { ServiceContractProvider } from './ServiceContractProvider';
import { UserFileProvider } from './UserFileProvider';

/** Files with the same name, ignoring case and Unicode width, are versions of one document. */
export const fileNameKey = (name: string) => name.normalize('NFKC').toLowerCase();

/**
 * Where a record stands, by the PoC's export rule. A decision counts only on the confirmation it was made under;
 * after the list is confirmed again it is stale and the record awaits review.
 */
export function recordStanding(
  record: Pick<Fs251Record, 'match' | 'decisions'>,
  superseded: boolean,
  contract: Pick<ServiceContract, 'locationsConfirmedAt'>,
): Pick<Fs251RecordResult, 'status' | 'acceptedLocationId' | 'decisionStale'> {
  const decision = record.decisions.at(-1);
  const confirmedAt = contract.locationsConfirmedAt;
  const decisionStale = !!decision && decision.locationsConfirmedAt.getTime() !== confirmedAt?.getTime();
  let status: Fs251RecordStatus;
  if (superseded) status = 'superseded';
  else if (!confirmedAt) status = 'awaiting_contract_confirmation';
  else if (decisionStale) status = 'awaiting_review';
  else if (decision) {
    status =
      decision.action === 'approve' ? 'accepted_manual' : decision.action === 'reject' ? 'rejected' : 'awaiting_review';
  } else status = record.match?.status ?? 'unmatched';
  const acceptedLocationId =
    status === 'accepted_manual'
      ? (decision?.contractualLocation ?? null)
      : status === 'accepted_auto'
        ? (record.match?.acceptedLocationId ?? null)
        : null;
  return { status, acceptedLocationId, decisionStale };
}

/**
 * A contract's FS251 records: what jobs extracted, people's review of their matches and their export. A record from a
 * file that a newer upload with the same name replaced is superseded: it is listed, but neither matched nor reviewed.
 */
export class Fs251RecordProvider {
  @Inject() declare private serviceContractProvider: ServiceContractProvider;
  @Inject() declare private userFileProvider: UserFileProvider;
  @Inject() declare private fs251RecordRepository: Fs251RecordRepository;
  @Inject() declare private fs251JobProgressRepository: Fs251JobProgressRepository;
  @Inject() declare private contractualLocationRepository: ContractualLocationRepository;
  @Inject() declare private locationRepository: LocationRepository;

  /** Every FS251 file uploaded to the contract, oldest first. */
  async contractFiles(contract: ObjectId): Promise<UserFile[]> {
    const jobs = await this.fs251JobProgressRepository.find({ contractId: contract }, { projection: { files: 1 } });
    const files = await this.userFileProvider.find(jobs.flatMap((job) => job.files));
    return files.sort(
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a._id.toHexString().localeCompare(b._id.toHexString()),
    );
  }

  /** IDs of the files a newer upload with the same name replaced. */
  async supersededFiles(contract: ObjectId): Promise<Set<string>> {
    const latest = new Map<string, UserFile>();
    const files = await this.contractFiles(contract);
    for (const file of files) latest.set(fileNameKey(file.filename), file);
    const current = new Set([...latest.values()].map((file) => file._id.toHexString()));
    return new Set(files.map((file) => file._id.toHexString()).filter((id) => !current.has(id)));
  }

  async listRecords(contract: ObjectId): Promise<Fs251RecordResult[]> {
    const serviceContract = await this.serviceContractProvider.findOneOrFail(contract);
    const superseded = await this.supersededFiles(contract);
    const records = await this.fs251RecordRepository.find({ contract }, { sort: { fileName: 1, page: 1, _id: 1 } });
    const sites = await this.sitesOf(contract);
    return records.map((record) => this.toResult(record, superseded, serviceContract, sites));
  }

  /** Match the contract's current records against its contractual locations. */
  async rematch(contract: ObjectId): Promise<void> {
    const serviceContract = await this.serviceContractProvider.findOneOrFail(contract);
    const superseded = await this.supersededFiles(contract);
    const locations = await this.contractualLocationRepository.find({ contract });
    const confirmed = !!serviceContract.locationsConfirmedAt;
    for (const record of await this.fs251RecordRepository.find({ contract })) {
      if (superseded.has(record.file.toHexString())) continue;
      await this.fs251RecordRepository.persist({ ...record, match: matchRecord(record, locations, confirmed) });
    }
    await this.fileSublocations(contract);
  }

  /** Approve a candidate location, reject the record, or reopen it for review. */
  async decide(
    _id: ObjectId,
    action: Fs251DecisionAction,
    contractualLocation: ObjectId | null,
    note: string,
    decidedBy: ObjectId,
  ): Promise<Fs251RecordResult> {
    const record = await this.findOneOrFail(_id);
    const serviceContract = await this.serviceContractProvider.findOneOrFail(record.contract);
    const confirmedAt = serviceContract.locationsConfirmedAt;
    if (!confirmedAt) throw conflict('Confirm the contractual location list first.');
    const superseded = await this.supersededFiles(record.contract);
    if (superseded.has(record.file.toHexString())) {
      throw conflict('This record is from an earlier version of its file; review the current version instead.');
    }
    if (action === 'approve') {
      if (!contractualLocation) throw badRequest('Choose the contractual location to approve.');
      const location = await this.contractualLocationRepository.findOne(
        { _id: contractualLocation, contract: record.contract },
        { projection: { _id: 1 } },
      );
      if (!location) throw badRequest('Choose a contractual location of this contract.');
    }
    const updated = await this.fs251RecordRepository.persist({
      ...record,
      decisions: [
        ...record.decisions,
        {
          action,
          contractualLocation: action === 'approve' ? contractualLocation : null,
          note,
          decidedBy,
          decidedAt: new Date(),
          locationsConfirmedAt: confirmedAt,
        },
      ],
    });
    await this.fileSublocations(record.contract);
    const sites = await this.sitesOf(record.contract);
    return this.toResult(await this.findOneOrFail(updated._id), superseded, serviceContract, sites);
  }

  /** Choose one of an address lookup's candidates for the record's premises, then match the record again. */
  async selectGeography(_id: ObjectId, evidenceId: string, candidateId: string): Promise<Fs251RecordResult> {
    const record = await this.findOneOrFail(_id);
    const evidence = record.geography.find((e) => e.id === evidenceId && e.active && e.sourceText === record.premises);
    if (!evidence) throw conflict('The address lookup is out of date. Run extraction again.');
    if (!evidence.candidates.some((candidate) => candidate.id === candidateId)) {
      throw badRequest('Choose one of the returned address candidates.');
    }
    const serviceContract = await this.serviceContractProvider.findOneOrFail(record.contract);
    const superseded = await this.supersededFiles(record.contract);
    const selectedAt = new Date();
    const geography = record.geography.map((e) =>
      e.id === evidenceId
        ? { ...e, selectedId: candidateId, selection: 'manual' as const, status: 'resolved' as const, selectedAt }
        : e,
    );
    const locations = await this.contractualLocationRepository.find({ contract: record.contract });
    const match = superseded.has(record.file.toHexString())
      ? record.match
      : matchRecord({ ...record, geography }, locations, !!serviceContract.locationsConfirmedAt);
    const updated = await this.fs251RecordRepository.persist({ ...record, geography, match });
    await this.fileSublocations(record.contract);
    const sites = await this.sitesOf(record.contract);
    return this.toResult(await this.findOneOrFail(updated._id), superseded, serviceContract, sites);
  }

  /**
   * File each accepted record under a site (sublocation) of its contractual location, and unfile the rest. The site
   * is the one the record is already filed under in that location, else the one whose name is similar to the name
   * printed in the record's premises, else a new site made as saferp's `mergeFs251WithContractualLocation` makes it.
   * Sites are never deleted here: an unfiled record leaves its site in place, as saferp keeps merged locations.
   */
  async fileSublocations(contract: ObjectId): Promise<void> {
    const serviceContract = await this.serviceContractProvider.findOneOrFail(contract);
    const superseded = await this.supersededFiles(contract);
    const [records, parents, sites] = await Promise.all([
      this.fs251RecordRepository.find({ contract }, { sort: { createdAt: 1, _id: 1 } }),
      this.contractualLocationRepository.find({ contract }),
      this.locationRepository.find({ contract }),
    ]);
    for (const record of records) {
      const { acceptedLocationId } = recordStanding(record, superseded.has(record.file.toHexString()), serviceContract);
      const parent = acceptedLocationId && parents.find((p) => p._id.equals(acceptedLocationId));
      let site: Location | undefined;
      if (parent) {
        const siblings = sites.filter((s) => s.contractualCode === parent.contractualCode);
        site =
          siblings.find((s) => record.location?.equals(s._id)) ??
          findSameSite(sublocationName(record) || parent.contractualName, siblings);
        if (!site) {
          site = await this.createSite(record, parent);
          sites.push(site);
        }
      }
      const location = site?._id ?? null;
      if (location?.toHexString() !== record.location?.toHexString()) {
        await this.fs251RecordRepository.persist({ ...record, location });
      }
    }
  }

  /** saferp `mergeFs251WithContractualLocation`: a site named by the FS251, in its contractual location. */
  private createSite(record: Fs251Record, parent: ContractualLocation): Promise<Location> {
    const [point] = resolvedPoints(record.premises, record.geography);
    const geometry: Geometry | null =
      parent.geometry ?? (point ? { type: 'Point', coordinates: [point.longitude, point.latitude] } : null);
    return this.locationRepository.create({
      _id: new ObjectId(),
      contract: record.contract,
      name: sublocationName(record) || parent.contractualName,
      type: null,
      contractualName: parent.contractualName,
      contractualCode: parent.contractualCode,
      address: { address1: record.premises, chiAddress1: parent.address.chiAddress1 },
      geometry,
      inspectionFrequency: 'Annually',
      normalOpeningPeriods: [],
      remarks: '',
    });
  }

  /** The contract's FS251 audit export: files, locations and every record with its standing, as JSON. */
  async exportContract(contract: ObjectId) {
    const serviceContract = await this.serviceContractProvider.findOneOrFail(contract);
    const [files, locations, records] = await Promise.all([
      this.contractFiles(contract),
      this.contractualLocationRepository.find({ contract }, { sort: { contractualCode: 1, _id: 1 } }),
      this.listRecords(contract),
    ]);
    const superseded = await this.supersededFiles(contract);
    return {
      schemaVersion: '1.0.0',
      exportedAt: new Date(),
      contract: serviceContract,
      files: files.map(({ _id, filename, contentType, size, sha256, createdAt }) => ({
        _id,
        filename,
        contentType,
        size,
        sha256,
        createdAt,
        superseded: superseded.has(_id.toHexString()),
      })),
      contractualLocations: locations,
      records,
      limitations: [
        'Reference-set accuracy has not been established.',
        'Geographic suggestions do not establish contract coverage.',
      ],
    };
  }

  private async findOneOrFail(_id: ObjectId): Promise<Fs251Record> {
    const record = await this.fs251RecordRepository.findOne({ _id });
    if (!record) throw notFound('FS251 record', _id.toHexString());
    return record;
  }

  /** The contract's sites by ID, for the site fields of listed records. */
  private async sitesOf(contract: ObjectId): Promise<ReadonlyMap<string, Location>> {
    const sites = await this.locationRepository.find({ contract });
    return new Map(sites.map((site) => [site._id.toHexString(), site]));
  }

  private toResult(
    record: Fs251Record,
    superseded: ReadonlySet<string>,
    contract: Pick<ServiceContract, 'locationsConfirmedAt'>,
    sites: ReadonlyMap<string, Location>,
  ): Fs251RecordResult {
    const { extractedText: _text, vision, ...rest } = record;
    const isSuperseded = superseded.has(record.file.toHexString());
    const certificate = vision?.response.certificate;
    const site = record.location ? sites.get(record.location.toHexString()) : undefined;
    const address = site
      ? [site.address.address1, site.address.address2, site.address.address3].filter(Boolean).join(', ')
      : null;
    return {
      ...rest,
      visionModel: vision?.model ?? null,
      superseded: isSuperseded,
      ...recordStanding(record, isSuperseded, contract),
      companyName: certificate?.contractor.name ?? null,
      date: certificate?.signing.date ?? null,
      geoAddress: resolvedPoints(record.premises, record.geography)[0]?.geoAddress ?? null,
      sublocationName: site?.name ?? sublocationName(record),
      locationCode: site?.name ?? null,
      locationName: address || null,
      locationContractualCode: site?.contractualCode ?? null,
      locationContractualName: site?.contractualName ?? null,
    };
  }
}
