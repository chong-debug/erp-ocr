import type { LocationFilter, LocationInit, LocationQuery, LocationResponse } from '@erp-ocr/contract/core';
import { ContractualLocationRepository, Fs251RecordRepository, LocationRepository } from '@erp-ocr/db/core';
import { notFound } from '@erp-ocr/http';
import { type Location, newLocationDefaults, storedLocation } from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';
import { ObjectId } from 'bson';
import type { Filter } from 'mongodb';

import { containsText } from './containsText';
import { inheritFromContractualLocation, parentOf } from './inheritLocation';
import { ServiceContractProvider } from './ServiceContractProvider';

const DEFAULT_LOCATION_SORT = [['name', 1]] as const;
const ENGLISH_LINES = ['address.address1', 'address.address2', 'address.address3'];
const CHINESE_LINES = ['address.chiAddress1', 'address.chiAddress2', 'address.chiAddress3'];

/** A contract's sites, each filed under a contractual location by its code; saferp `LocationProvider`. */
export class LocationProvider {
  @Inject() declare private serviceContractProvider: ServiceContractProvider;
  @Inject() declare private contractualLocationRepository: ContractualLocationRepository;
  @Inject() declare private locationRepository: LocationRepository;
  @Inject() declare private fs251RecordRepository: Fs251RecordRepository;

  /**
   * A page of sites, each with what it lacks inherited from its contractual location and with the FS251 certificates
   * filed under it as saferp's certificate attachments. Filters and sorting see the stored values.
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
    const records = await this.fs251RecordRepository.find(
      { contract: filter.contract, location: { $in: locations.map((location) => location._id) } },
      { sort: { createdAt: 1, _id: 1 } },
    );
    return locations.map((location) => ({
      ...inheritFromContractualLocation(location, parentOf(location, parents)),
      attachments: records
        .filter((record) => record.location?.equals(location._id))
        .map((record) => ({
          _id: record._id,
          type: 'certificate' as const,
          file: record.file,
          code: record.serial ?? `${record.fileName} p.${record.page}`,
        })),
    }));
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
