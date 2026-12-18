import type {
  LocationAttachment,
  LocationCertificate,
  LocationFilter,
  LocationInit,
  LocationQuery,
  LocationResponse,
} from '@erp-ocr/contract/core';
import {
  AttachmentRepository,
  CertificateRepository,
  ContractualLocationRepository,
  Fs251RecordRepository,
  LocationRepository,
} from '@erp-ocr/db/core';
import { notFound } from '@erp-ocr/http';
import { type Attachment, type Location, newLocationDefaults, storedLocation } from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';
import { ObjectId } from 'bson';
import type { Filter } from 'mongodb';

import { containsText } from './containsText';
import { inheritFromContractualLocation, parentOf } from './inheritLocation';
import { ServiceContractProvider } from './ServiceContractProvider';

const DEFAULT_LOCATION_SORT = [['name', 1]] as const;
const ENGLISH_LINES = ['address.address1', 'address.address2', 'address.address3'];
const CHINESE_LINES = ['address.chiAddress1', 'address.chiAddress2', 'address.chiAddress3'];

/** A site's certificate attachment, as the site lists it. */
const attachmentOf = (attachment: Attachment): LocationAttachment => ({
  _id: attachment._id,
  type: 'certificate',
  file: attachment.file,
  code: attachment.code,
});

/** A contract's sites, each filed under a contractual location by its code; saferp `LocationProvider`. */
export class LocationProvider {
  @Inject() declare private serviceContractProvider: ServiceContractProvider;
  @Inject() declare private contractualLocationRepository: ContractualLocationRepository;
  @Inject() declare private locationRepository: LocationRepository;
  @Inject() declare private fs251RecordRepository: Fs251RecordRepository;
  @Inject() declare private attachmentRepository: AttachmentRepository;
  @Inject() declare private certificateRepository: CertificateRepository;

  /**
   * A page of sites, each with what it lacks inherited from its contractual location and with its certificate
   * attachments, as saferp stores them: filed from FS251 uploads or added with 新增 FS251. Filters and sorting see the
   * stored values.
   */
  async find({ skip, limit, sort, ...filter }: LocationQuery): Promise<LocationResponse[]> {
    await this.serviceContractProvider.findOneOrFail(filter.contract);
    const locations = await this.locationRepository.find(this.toMongoFilter(filter), {
      sort: { ...Object.fromEntries(sort ?? DEFAULT_LOCATION_SORT), _id: 1 },
      skip,
      limit,
    });
    const parents = await this.contractualLocationRepository.find({
      contract: filter.contract,
      contractualCode: { $in: [...new Set(locations.flatMap((location) => location.contractualCode ?? []))] },
    });
    const attachments = await this.siteAttachments(locations.map((location) => location._id));
    return locations.map((location) => ({
      ...inheritFromContractualLocation(location, parentOf(location, parents)),
      attachments: attachments
        .filter((item) => item.links.some((link) => link.location.equals(location._id)))
        .map(attachmentOf),
    }));
  }

  /** saferp `getLocation`: one site, as `find` lists it. */
  async findOne(_id: ObjectId): Promise<LocationResponse> {
    const location = await this.findOneOrFail(_id);
    const [parent, attachments] = await Promise.all([
      location.contractualCode
        ? this.contractualLocationRepository.findOne({
            contract: location.contract,
            contractualCode: location.contractualCode,
          })
        : null,
      this.siteAttachments([location._id]),
    ]);
    return {
      ...inheritFromContractualLocation(location, parent ?? undefined),
      attachments: attachments.map(attachmentOf),
    };
  }

  /**
   * A site's FS251 certificates, oldest first, from saferp's `attachment` and `certificate` records: those filed from
   * FS251 uploads and those added with 新增 FS251. A filed one also gives the page of its upload it was read from; an
   * added one is its whole file.
   */
  async certificates(_id: ObjectId): Promise<LocationCertificate[]> {
    const location = await this.findOneOrFail(_id);
    const attachments = (await this.siteAttachments([location._id])).filter((attachment) => attachment.file);
    const ids = attachments.map((attachment) => attachment._id);
    const [certificates, records] = await Promise.all([
      this.certificateRepository.find({ attachment: { $in: ids } }),
      // A filed certificate's attachment has its FS251 record's `_id`.
      this.fs251RecordRepository.find({ _id: { $in: ids } }, { projection: { page: 1, endPage: 1 } }),
    ]);
    return attachments.flatMap((attachment) => {
      const certificate = certificates.find((item) => item.attachment.equals(attachment._id));
      const record = records.find((item) => item._id.equals(attachment._id));
      if (!certificate) return [];
      return [
        {
          attachment: {
            _id: attachment._id,
            code: attachment.code,
            file: attachment.file!,
            fileType: attachment.fileType === 'image' ? ('image' as const) : ('pdf' as const),
            page: record?.page ?? null,
            endPage: record?.endPage ?? null,
            revision: attachment.revision,
            updatedAt: attachment.updatedAt,
          },
          certificate,
        },
      ];
    });
  }

  /** The certificate attachments of these sites, oldest first. */
  private siteAttachments(locations: readonly ObjectId[]): Promise<Attachment[]> {
    return this.attachmentRepository.find(
      { type: 'certificate', 'links.location': { $in: [...locations] } },
      { sort: { createdAt: 1, _id: 1 } },
    );
  }

  async count(filter: LocationFilter) {
    await this.serviceContractProvider.findOneOrFail(filter.contract);
    return this.locationRepository.count(this.toMongoFilter(filter));
  }

  /**
   * File a new site under a contractual location, copying its name and region and inheriting what else the site
   * lacks (`inheritFromContractualLocation`).
   */
  async create({ contract, contractualCode, ...init }: LocationInit) {
    await this.serviceContractProvider.findOneOrFail(contract);
    const parent = await this.contractualLocationRepository.findOne({ contract, contractualCode });
    if (!parent) throw notFound('contractual location', contractualCode);
    const now = new Date();
    const site: Location = {
      _id: new ObjectId(),
      contract,
      ...newLocationDefaults(),
      ...init,
      contractualCode,
      contractualName: parent.contractualName,
      region: parent.region,
      geometry: null,
      createdAt: now,
      updatedAt: now,
    };
    const { createdAt: _createdAt, updatedAt: _updatedAt, ...inherited } = inheritFromContractualLocation(site, parent);
    return this.locationRepository.create(storedLocation(inherited));
  }

  private async findOneOrFail(_id: ObjectId) {
    const location = await this.locationRepository.findOne({ _id });
    if (!location) throw notFound('location', _id.toHexString());
    return location;
  }

  private toMongoFilter({
    contract,
    quickSearch,
    type,
    name,
    contractualName,
    contractualCode,
    address,
    chiAddress,
    fs251DeadlineAtFrom,
    fs251DeadlineAtTo,
  }: LocationFilter): Filter<Location> {
    const filter: Filter<Location> = { contract };
    const and: Filter<Location>[] = [];
    const anyOf = (fields: string[], text: string) => ({
      $or: fields.map((field) => ({ [field]: containsText(text) })),
    });
    if (quickSearch) {
      and.push(
        anyOf(
          ['name', 'contractualName', 'contractualCode', 'division', 'region', ...ENGLISH_LINES, ...CHINESE_LINES],
          quickSearch,
        ),
      );
    }
    if (type) filter.type = type;
    if (name) filter.name = containsText(name);
    if (contractualName) filter.contractualName = containsText(contractualName);
    if (contractualCode) filter.contractualCode = containsText(contractualCode);
    if (address) and.push(anyOf(ENGLISH_LINES, address));
    if (chiAddress) and.push(anyOf(CHINESE_LINES, chiAddress));
    if (fs251DeadlineAtFrom || fs251DeadlineAtTo) {
      filter.fs251DeadlineAt = {
        ...(fs251DeadlineAtFrom && { $gte: fs251DeadlineAtFrom }),
        ...(fs251DeadlineAtTo && { $lte: fs251DeadlineAtTo }),
      };
    }
    if (and.length) filter.$and = and;
    return filter;
  }
}
