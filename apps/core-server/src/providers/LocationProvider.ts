import type { LocationFilter, LocationInit, LocationQuery } from '@erp-ocr/contract/core';
import { ContractualLocationRepository, LocationRepository } from '@erp-ocr/db/core';
import { notFound } from '@erp-ocr/http';
import type { Location } from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';
import { ObjectId } from 'bson';
import type { Filter } from 'mongodb';

import { containsText } from './containsText';
import { ServiceContractProvider } from './ServiceContractProvider';

const DEFAULT_LOCATION_SORT = [['name', 1]] as const;
const ENGLISH_LINES = ['address.address1', 'address.address2', 'address.address3'];
const CHINESE_LINES = ['address.chiAddress1', 'address.chiAddress2', 'address.chiAddress3'];

/** A contract's sites, each filed under a contractual location by its code; saferp `LocationProvider`. */
export class LocationProvider {
  @Inject() declare private serviceContractProvider: ServiceContractProvider;
  @Inject() declare private contractualLocationRepository: ContractualLocationRepository;
  @Inject() declare private locationRepository: LocationRepository;

  async find({ skip, limit, sort, ...filter }: LocationQuery) {
    await this.serviceContractProvider.findOneOrFail(filter.contract);
    return this.locationRepository.find(this.toMongoFilter(filter), {
      sort: { ...Object.fromEntries(sort ?? DEFAULT_LOCATION_SORT), _id: 1 },
      skip,
      limit,
    });
  }

  async count(filter: LocationFilter) {
    await this.serviceContractProvider.findOneOrFail(filter.contract);
    return this.locationRepository.count(this.toMongoFilter(filter));
  }

  /** File a new site under a contractual location, copying its name and region. */
  async create({ contract, contractualCode, ...init }: LocationInit) {
    await this.serviceContractProvider.findOneOrFail(contract);
    const parent = await this.contractualLocationRepository.findOne({ contract, contractualCode });
    if (!parent) throw notFound('contractual location', contractualCode);
    return this.locationRepository.create({
      _id: new ObjectId(),
      contract,
      ...init,
      contractualCode,
      contractualName: parent.contractualName,
      region: parent.region,
      geometry: null,
    });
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
          [
            'name',
            'contractualName',
            'contractualCode',
            'organization',
            'division',
            'region',
            ...ENGLISH_LINES,
            ...CHINESE_LINES,
          ],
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
