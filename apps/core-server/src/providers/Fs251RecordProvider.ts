import type { Fs251CorrectionBody } from '@erp-ocr/contract/core';
import {
  AttachmentRepository,
  CertificateRepository,
  ContractualLocationRepository,
  Fs251JobProgressRepository,
  Fs251RecordRepository,
  LocationRepository,
} from '@erp-ocr/db/core';
import { badRequest, conflict, notFound } from '@erp-ocr/http';
import { Fs251CorrectedField, newLocationDefaults, storedLocation } from '@erp-ocr/schema';
import type {
  ContractualLocation,
  Fs251Correction,
  Fs251DecisionAction,
  Fs251Record,
  Fs251RecordResult,
  Fs251RecordStatus,
  Geometry,
  Location,
  LocationType,
  ServiceContract,
  UploadedUserFile,
} from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';
import { EJSON, ObjectId } from 'bson';

import { authorizedSignatory, companyName } from '../fs251/contractor';
import { resolvedPoints } from '../fs251/geography';
import { matchRecord } from '../fs251/matching';
import { recordDeadline, recordIssuedAt, recordRows } from '../fs251/recordRows';
import { filledSite, siteAddressLines, WHOLE_BUILDING } from '../fs251/siteFields';
import { suggestedType } from '../fs251/siteType';
import { findSameSite, joinedAddress, nextSiteCode, siteAddress } from '../fs251/sublocation';
import { normalize } from '../fs251/wording';
import { parentOf } from './inheritLocation';
import { ServiceContractProvider } from './ServiceContractProvider';
import { UserFileProvider } from './UserFileProvider';

/** The warnings about a scanned field that a person's correction answers. */
const FIELD_WARNINGS: Record<Fs251CorrectedField, RegExp | null> = {
  serial: /^(Serial number|Missing certificate serial number|Pages of this file show different serial numbers)/,
  client: /^Client name/,
  premises: /^(Premises|Missing address)/,
  companyName: null,
  parts: /^(Page \d+: )?Part [123] row|^Part 1–3 table OCR failed/,
};

/** Files with the same name, ignoring case and Unicode width, are versions of one document. */
export const fileNameKey = (name: string) => name.normalize('NFKC').toLowerCase();

/** Whether a stored document already holds these values, so an unchanged one is not written again. */
const sameFields = (stored: object, fields: object) =>
  Object.entries(fields).every(
    ([key, value]) => EJSON.stringify(value) === EJSON.stringify((stored as Record<string, unknown>)[key] ?? null),
  );

/**
 * Where a record stands, by the PoC's export rule. A person's decision counts without a confirmed location list. A
 * decision made under one confirmation is stale after the list is confirmed again, and the record awaits review; one
 * made before any confirmation stays.
 */
export function recordStanding(
  record: Pick<Fs251Record, 'match' | 'decisions'>,
  superseded: boolean,
  contract: Pick<ServiceContract, 'locationsConfirmedAt'>,
): Pick<Fs251RecordResult, 'status' | 'acceptedLocationId' | 'decisionStale'> {
  const decision = record.decisions.at(-1);
  const confirmedAt = contract.locationsConfirmedAt ?? null;
  const decidedAt = decision?.locationsConfirmedAt ?? null;
  const decisionStale = !!decidedAt && decidedAt.getTime() !== confirmedAt?.getTime();
  let status: Fs251RecordStatus;
  if (superseded) status = 'superseded';
  else if (decision && !decisionStale) {
    status =
      decision.action === 'approve' ? 'accepted_manual' : decision.action === 'reject' ? 'rejected' : 'awaiting_review';
  } else if (!confirmedAt) status = 'awaiting_contract_confirmation';
  else if (decisionStale) status = 'awaiting_review';
  else status = record.match?.status ?? 'unmatched';
  const acceptedLocationId =
    status === 'accepted_manual'
      ? (decision?.contractualLocation ?? null)
      : status === 'accepted_auto'
        ? (record.match?.acceptedLocationId ?? null)
        : null;
  return { status, acceptedLocationId, decisionStale };
}

/** The saferp address lines of a record's site; a record without premises is the contractual location's building. */
function recordSiteLines(record: Fs251Record, parent: Pick<ContractualLocation, 'contractualName'>) {
  return siteAddress(record)
    ? siteAddressLines(record, parent.contractualName)
    : { address1: parent.contractualName, address2: WHOLE_BUILDING, address3: null };
}

/**
 * The 類別 of the sublocation an accepted record is filed under: the one a person approved it with, else for an
 * automatic match the one its Part 1 codes suggest. Null when there is none, so the record waits for a person.
 */
export function acceptedType(
  record: Pick<Fs251Record, 'decisions' | 'vision'>,
  status: Fs251RecordStatus,
): LocationType | null {
  if (status === 'accepted_manual') return record.decisions.at(-1)?.type ?? null;
  if (status === 'accepted_auto') return suggestedType(record);
  return null;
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
  @Inject() declare private attachmentRepository: AttachmentRepository;
  @Inject() declare private certificateRepository: CertificateRepository;

  /** Every FS251 file uploaded to the contract, oldest first. */
  async contractFiles(contract: ObjectId): Promise<UploadedUserFile[]> {
    // Records outlive their job: a deleted job's files stay known through the records read from them, so uploading
    // one again is a duplicate rather than a second copy whose records cannot be found.
    const jobs = await this.fs251JobProgressRepository.find({ contractId: contract }, { projection: { files: 1 } });
    const records = await this.fs251RecordRepository.find({ contract }, { projection: { file: 1 } });
    const ids = new Map<string, ObjectId>();
    for (const id of [...jobs.flatMap((job) => job.files), ...records.map((record) => record.file)])
      ids.set(id.toHexString(), id);
    const files = await this.userFileProvider.find([...ids.values()]);
    return files.sort(
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a._id.toHexString().localeCompare(b._id.toHexString()),
    );
  }

  /** IDs of the files a newer upload with the same name replaced. */
  async supersededFiles(contract: ObjectId): Promise<Set<string>> {
    const latest = new Map<string, UploadedUserFile>();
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

  /** Approve a candidate or any contractual location, reject the record, or reopen it; the list need not be confirmed. */
  async decide(
    _id: ObjectId,
    {
      action,
      contractualLocation,
      type,
      note,
      decidedBy,
    }: {
      action: Fs251DecisionAction;
      contractualLocation: ObjectId | null;
      type: LocationType | null;
      note: string;
      decidedBy: ObjectId;
    },
  ): Promise<Fs251RecordResult> {
    const record = await this.findOneOrFail(_id);
    const serviceContract = await this.serviceContractProvider.findOneOrFail(record.contract);
    const confirmedAt = serviceContract.locationsConfirmedAt ?? null;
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
      if (!type) throw badRequest('Choose the 類別.');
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
          type: action === 'approve' ? type : null,
        },
      ],
    });
    await this.fileSublocations(record.contract);
    const sites = await this.sitesOf(record.contract);
    return this.toResult(await this.findOneOrFail(updated._id), superseded, serviceContract, sites);
  }

  /**
   * Correct scanned fields after a scan. The scanned value is kept in the correction, the warnings about a corrected
   * field are dropped, and a new address is matched again. An accepted or rejected record must be reopened first, so a
   * filed site never silently changes its address.
   */
  async correct(_id: ObjectId, body: Fs251CorrectionBody, correctedBy: ObjectId): Promise<Fs251RecordResult> {
    const record = await this.findOneOrFail(_id);
    const serviceContract = await this.serviceContractProvider.findOneOrFail(record.contract);
    const superseded = await this.supersededFiles(record.contract);
    const isSuperseded = superseded.has(record.file.toHexString());
    if (isSuperseded) {
      throw conflict('This record is from an earlier version of its file; correct the current version instead.');
    }
    const rows = recordRows(record);
    const nextRows = {
      inspectionItems: body.inspectionItems ?? rows.inspectionItems,
      installationWorks: body.installationWorks ?? rows.installationWorks,
      defects: body.defects ?? rows.defects,
    };
    const current: Record<Fs251CorrectedField, string | null> = {
      serial: record.serial,
      client: record.client,
      premises: record.premises,
      companyName: companyName(record),
      parts: EJSON.stringify(rows),
    };
    const next: Record<Fs251CorrectedField, string | null> = {
      serial: body.serial === undefined ? record.serial : (body.serial ?? '').replace(/\s+/g, '') || null,
      client: body.client ?? record.client,
      premises: body.premises ?? record.premises,
      companyName: body.companyName === undefined ? current.companyName : body.companyName || null,
      parts: EJSON.stringify(nextRows),
    };
    // The rows decide neither the match nor the filing, so they can be corrected in any standing.
    const { status } = recordStanding(record, false, serviceContract);
    const scannedChanged = Fs251CorrectedField.options.some(
      (field) => field !== 'parts' && next[field] !== current[field],
    );
    if (scannedChanged && (status === 'accepted_manual' || status === 'accepted_auto' || status === 'rejected')) {
      throw conflict('Reopen the record before correcting its serial number, client or address.');
    }
    if (next.serial !== null && !/^(?:\d{11}|\d{18})$/.test(next.serial)) {
      throw badRequest('A serial number has 11 or 18 digits.');
    }
    const correctedAt = new Date();
    const corrections: Fs251Correction[] = Fs251CorrectedField.options
      .filter((field) => next[field] !== current[field])
      .map((field) => ({ field, from: current[field], to: next[field], correctedBy, correctedAt }));
    if (!corrections.length)
      return this.toResult(record, superseded, serviceContract, await this.sitesOf(record.contract));
    const fields = new Set(corrections.map((correction) => correction.field));
    const warnings = record.warnings.filter(
      (warning) => ![...fields].some((field) => FIELD_WARNINGS[field]?.test(warning)),
    );
    let updated: Fs251Record = {
      ...record,
      // The company name is not a scanned field of the record: it lives in its correction.
      serial: next.serial,
      client: next.client ?? record.client,
      premises: next.premises ?? record.premises,
      ...(fields.has('parts') && nextRows),
      warnings,
      corrections: [...(record.corrections ?? []), ...corrections],
    };
    if (fields.has('premises')) {
      const locations = await this.contractualLocationRepository.find({ contract: record.contract });
      updated = { ...updated, match: matchRecord(updated, locations, !!serviceContract.locationsConfirmedAt) };
    }
    await this.fs251RecordRepository.persist(updated);
    await this.fileSublocations(record.contract);
    const sites = await this.sitesOf(record.contract);
    return this.toResult(await this.findOneOrFail(_id), superseded, serviceContract, sites);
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
   * File each accepted record under a sublocation of its contractual location, and unfile the rest. A sublocation is
   * one address and one 類別: the one the record is already filed under, else one of that 類別 (or none yet) whose
   * address is similar, else a new one made as saferp's `mergeFs251WithContractualLocation` makes it. An automatic
   * match without a suggested 類別 waits for a person.
   * Sites are never deleted here: an unfiled record leaves its site in place, as saferp keeps merged locations.
   * Every run then fills what each filed site is missing from its records and contractual location (`filledSite`).
   */
  async fileSublocations(contract: ObjectId): Promise<void> {
    const serviceContract = await this.serviceContractProvider.findOneOrFail(contract);
    const superseded = await this.supersededFiles(contract);
    const [records, parents, sites] = await Promise.all([
      this.fs251RecordRepository.find({ contract }, { sort: { createdAt: 1, _id: 1 } }),
      this.contractualLocationRepository.find({ contract }),
      this.locationRepository.find({ contract }),
    ]);
    const filed = new Map<string, Fs251Record[]>();
    const placed: Fs251Record[] = [];
    for (const record of records) {
      const standing = recordStanding(record, superseded.has(record.file.toHexString()), serviceContract);
      const { acceptedLocationId } = standing;
      const type = acceptedType(record, standing.status);
      const parent = type && acceptedLocationId && parents.find((p) => p._id.equals(acceptedLocationId));
      let site: Location | undefined;
      if (type && parent) {
        const siblings = sites.filter((s) => s.contractualCode === parent.contractualCode);
        // One sublocation is one address and one 類別; one filed before 類別 was asked takes the chosen one.
        const sameType = siblings.filter((s) => s.type === type || s.type === null);
        // A site filed earlier with the whole premises on line 1 is still that site; filling rewrites its lines.
        const whole = normalize(siteAddress(record));
        site =
          sameType.find((s) => record.location?.equals(s._id)) ??
          sameType.find((s) => !s.address.address2 && !s.address.address3 && normalize(s.address.address1) === whole) ??
          findSameSite(joinedAddress(recordSiteLines(record, parent)), sameType);
        if (site && site.type !== type) {
          const typed: Location = await this.locationRepository.persist(storedLocation({ ...site, type }));
          sites.splice(sites.indexOf(site), 1, typed);
          site = typed;
        }
        if (!site) {
          site = await this.createSite(record, parent, siblings, type);
          sites.push(site);
        }
      }
      const location = site?._id ?? null;
      if (location) filed.set(location.toHexString(), [...(filed.get(location.toHexString()) ?? []), record]);
      if (location?.toHexString() !== record.location?.toHexString()) {
        await this.fs251RecordRepository.persist({ ...record, location });
      }
      placed.push({ ...record, location });
    }
    await this.storeCertificates(contract, placed, sites);
    for (const site of sites) {
      const filled = filledSite(site, filed.get(site._id.toHexString()) ?? [], parentOf(site, parents));
      if (filled) await this.locationRepository.persist(storedLocation(filled));
    }
  }

  /**
   * saferp `mergeFs251WithContractualLocation`'s certificate: each filed record with a serial number is stored as its
   * site's certificate `attachment` (code: the serial; revision: one more than the site's latest) and `certificate`
   * (Parts 1–3 rows, issued on the earliest Part 1 completion date, expiring a year less a day later). The attachment's
   * `_id` is the record's, so each run keeps them in step with the record, and removes them once it is unfiled or has
   * no serial. A serial already coding another attachment of the group is not stored, with a warning on the record.
   */
  private async storeCertificates(contract: ObjectId, records: readonly Fs251Record[], sites: readonly Location[]) {
    const files = await this.contractFiles(contract);
    const stored = await this.attachmentRepository.find({ _id: { $in: records.map((record) => record._id) } });
    const wanted = new Set<string>();
    for (const record of records) {
      const site = record.location && sites.find((item) => item._id.equals(record.location!));
      if (!site || !record.serial) continue;
      const current = stored.find((item) => item._id.equals(record._id));
      const taken = await this.attachmentRepository.findOne(
        { groupId: site.groupId, code: record.serial, _id: { $ne: record._id } },
        { projection: { _id: 1 } },
      );
      if (taken) {
        const warning = `Certificate not stored: serial ${record.serial} already codes another certificate attachment`;
        if (!record.warnings.includes(warning)) {
          await this.fs251RecordRepository.persist({ ...record, warnings: [...record.warnings, warning] });
        }
        continue;
      }
      wanted.add(record._id.toHexString());
      const file = files.find((item) => item._id.equals(record.file));
      const linked = current?.links.some((link) => link.location.equals(site._id));
      const [latest] = linked
        ? []
        : await this.attachmentRepository.find(
            { groupId: site.groupId, 'links.location': site._id },
            { sort: { revision: -1 }, limit: 1 },
          );
      const attachment = {
        type: 'certificate' as const,
        links: [{ location: site._id }],
        file: record.file,
        fileType: file?.contentType === 'application/pdf' ? ('pdf' as const) : ('image' as const),
        groupId: site.groupId,
        contract: site.contract,
        code: record.serial,
        revision: linked ? current!.revision : (latest?.revision ?? -1) + 1,
      };
      if (!current) {
        await this.attachmentRepository.create({ _id: record._id, ...attachment, remark: null });
      } else if (!sameFields(current, attachment)) {
        await this.attachmentRepository.persist({ ...current, ...attachment });
      }
      const content = {
        ...recordRows(record),
        issuedAt: recordIssuedAt(record),
        deadlineAt: recordDeadline(record),
      };
      const certificate = await this.certificateRepository.findOne({ attachment: record._id });
      if (!certificate) {
        await this.certificateRepository.create({
          attachment: record._id,
          ...content,
          signatureImageId: null,
          issueBy: null,
          signedBy: null,
        });
      } else if (!sameFields(certificate, content)) {
        await this.certificateRepository.persist({ ...certificate, ...content });
      }
    }
    const unfiled = stored.filter((item) => !wanted.has(item._id.toHexString())).map((item) => item._id);
    if (unfiled.length) {
      await this.certificateRepository.deleteMany({ attachment: { $in: unfiled } });
      await this.attachmentRepository.deleteMany({ _id: { $in: unfiled } });
    }
  }

  /**
   * saferp `mergeFs251WithContractualLocation`, with saferp's codes and address lines: a site at the FS251's address
   * (`recordSiteLines`), coded by the next number under its contractual location (地點代碼 `A1.1` → `A1.1.1`), its
   * Chinese address (地點名稱（中文）) taken from the contractual location and its 類別 as approved.
   */
  private createSite(
    record: Fs251Record,
    parent: ContractualLocation,
    siblings: readonly Location[],
    type: LocationType,
  ): Promise<Location> {
    const [point] = resolvedPoints(record.premises, record.geography);
    const geometry: Geometry | null =
      parent.geometry ?? (point ? { type: 'Point', coordinates: [point.longitude, point.latitude] } : null);
    return this.locationRepository.create(
      storedLocation({
        _id: new ObjectId(),
        contract: record.contract,
        ...newLocationDefaults(),
        name: nextSiteCode(parent.contractualCode, siblings),
        type,
        contractualName: parent.contractualName,
        contractualCode: parent.contractualCode,
        address: { ...recordSiteLines(record, parent), chiAddress1: parent.address.chiAddress1 },
        geometry,
        remarks: '',
      }),
    );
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
      // saferp's Parts 1–3 rows, as 地點詳情 shows them: tesseract's, else the vision model's.
      ...recordRows(record),
      visionModel: vision?.model ?? null,
      corrections: record.corrections ?? [],
      superseded: isSuperseded,
      ...recordStanding(record, isSuperseded, contract),
      companyName: companyName(record),
      authorizedSignatory: authorizedSignatory(record),
      date: certificate?.signing.date ?? null,
      geoAddress: resolvedPoints(record.premises, record.geography)[0]?.geoAddress ?? null,
      suggestedType: suggestedType(record),
      locationType: site?.type ?? null,
      locationCode: site?.name ?? null,
      locationName: address || null,
      locationContractualCode: site?.contractualCode ?? null,
      locationContractualName: site?.contractualName ?? null,
    };
  }
}
