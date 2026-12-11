import type {
  ContractualLocationGroupsResult,
  ContractualLocationInit,
  ContractualLocationPatch,
  ContractualLocationWithLocationsQuery,
} from '@erp-ocr/contract/core';
import { ContractualLocationRepository, LocationRepository, ServiceContractRepository } from '@erp-ocr/db/core';
import { badRequest, conflict, notFound } from '@erp-ocr/http';
import type { ContractualLocation, ContractualLocationWithLocations, DraftContractualLocation } from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';
import { objectId } from '@jig-software/zod-bson';
import { ObjectId } from 'bson';
import type { ClientSession, Document, Filter } from 'mongodb';
import { z } from 'zod';

import { containsText } from './containsText';
import { ServiceContractProvider } from './ServiceContractProvider';

const DEFAULT_GROUP_SORT = [['contractualCode', 1]] as const;

/** One row of the group aggregation: a contractual location's id and how many sites it has. */
const GroupPageRow = z.object({ _id: objectId(), locationCount: z.number().int() });

/**
 * A contract's adopted location list. A tender job's drafts replace the list; confirming it marks the list final so
 * FS251 matching can start. Replacing the list or adding to it clears an earlier confirmation.
 */
export class ContractualLocationProvider {
  @Inject() declare private serviceContractProvider: ServiceContractProvider;
  @Inject() declare private serviceContractRepo: ServiceContractRepository;
  @Inject() declare private contractualLocationRepo: ContractualLocationRepository;
  @Inject() declare private locationRepo: LocationRepository;

  async find(contract: ObjectId) {
    await this.serviceContractProvider.findOneOrFail(contract);
    return this.contractualLocationRepo.find({ contract }, { sort: { contractualCode: 1, _id: 1 } });
  }

  async findOneOrFail(_id: ObjectId) {
    const location = await this.contractualLocationRepo.findOne({ _id });
    if (!location) throw notFound('contractual location', _id.toHexString());
    return location;
  }

  /** saferp `getLocationGroups`: each contractual location with the sites filed under its code. */
  async getLocationGroups({
    contract,
    quickSearch,
    contractualName,
    contractualCode,
    skip,
    limit,
    sort,
  }: ContractualLocationWithLocationsQuery): Promise<ContractualLocationGroupsResult> {
    await this.serviceContractProvider.findOneOrFail(contract);
    const filter: Filter<ContractualLocation> = { contract };
    // Like the dashboard, a quick search replaces the field filters.
    if (quickSearch) {
      const text = containsText(quickSearch);
      filter.$or = [
        'contractualCode',
        'contractualName',
        'department',
        'region',
        'address.address1',
        'address.chiAddress1',
      ].map((field) => ({ [field]: text }));
    } else {
      if (contractualName) filter.contractualName = containsText(contractualName);
      if (contractualCode) filter.contractualCode = containsText(contractualCode);
    }
    // The aggregation only orders and pages the groups, since they can be sorted by site count. The documents are then
    // read through the repositories, which validate them and fill defaults for records stored by older versions.
    const pipeline: Document[] = [
      { $match: filter },
      {
        $lookup: {
          from: this.locationRepo.collectionName,
          let: { contract: '$contract', contractualCode: '$contractualCode' },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [{ $eq: ['$contract', '$$contract'] }, { $eq: ['$contractualCode', '$$contractualCode'] }],
                },
              },
            },
            { $project: { _id: 1 } },
          ],
          as: 'locations',
        },
      },
      { $addFields: { locationCount: { $size: '$locations' } } },
      { $sort: { ...Object.fromEntries(sort ?? DEFAULT_GROUP_SORT), _id: 1 } },
      { $skip: skip },
      { $limit: limit },
      { $project: { _id: 1, locationCount: 1 } },
    ];
    const [totalGroups, rows] = await Promise.all([
      this.contractualLocationRepo.count(filter),
      this.contractualLocationRepo.aggregate(pipeline).toArray(),
    ]);
    const page = z.array(GroupPageRow).parse(rows);
    const contractualLocations = await this.contractualLocationRepo.find({ _id: { $in: page.map((row) => row._id) } });
    const sites = await this.locationRepo.find(
      { contract, contractualCode: { $in: contractualLocations.map((location) => location.contractualCode) } },
      { sort: { name: 1, _id: 1 } },
    );
    const byId = new Map(contractualLocations.map((location) => [location._id.toHexString(), location]));
    const groups = page.flatMap(({ _id, locationCount }): ContractualLocationWithLocations[] => {
      const contractualLocation = byId.get(_id.toHexString());
      if (!contractualLocation) return [];
      const locations = sites.filter((site) => site.contractualCode === contractualLocation.contractualCode);
      return [{ contractualLocation, locationCount, locations }];
    });
    return { totalGroups, groups };
  }

  async create({ contract, ...init }: ContractualLocationInit) {
    const serviceContract = await this.serviceContractProvider.findOneOrFail(contract);
    if (
      await this.contractualLocationRepo.findOne(
        { contract, contractualCode: init.contractualCode },
        // Covered by the { contract, contractualCode } index.
        { projection: { _id: 0, contract: 1 } },
      )
    ) {
      throw conflict(`Contractual location ${init.contractualCode} already exists.`);
    }
    const location = await this.contractualLocationRepo.create({
      _id: new ObjectId(),
      contract,
      ...init,
      district: null,
      geometry: null,
      structureNumber: null,
      ocrJobId: null,
      sourcePage: null,
      warnings: [],
    });
    await this.serviceContractRepo.persist({ ...serviceContract, locationsConfirmedAt: null });
    return location;
  }

  async update(_id: ObjectId, patch: ContractualLocationPatch) {
    const location = await this.findOneOrFail(_id);
    return this.contractualLocationRepo.persist({ ...location, ...patch });
  }

  /** Replace the contract's locations with these drafts, inside the caller's transaction. */
  async replaceWithDrafts(contract: ObjectId, drafts: readonly DraftContractualLocation[], session: ClientSession) {
    const serviceContract = await this.serviceContractProvider.findOneOrFail(contract);
    const now = new Date();
    const locations: ContractualLocation[] = drafts.map((draft) => ({
      _id: new ObjectId(),
      contract,
      contractualCode: draft.contractualCode ?? draft.rawData.itemNumber ?? '',
      contractualName: draft.contractualName,
      department: draft.department,
      address: draft.address,
      region: draft.region,
      district: draft.district,
      geometry: draft.geometry,
      mailTo: [],
      mailCc: [],
      structureNumber: draft.rawData.structureNumber,
      ocrJobId: draft.ocrJobId,
      sourcePage: draft.sourcePage,
      warnings: draft.warnings,
      createdAt: now,
      updatedAt: now,
    }));
    await this.contractualLocationRepo.deleteMany({ contract }, { session });
    await this.contractualLocationRepo.insertMany(locations, { session });
    await this.serviceContractRepo.persist({ ...serviceContract, locationsConfirmedAt: null }, { session });
  }

  async confirm(contract: ObjectId) {
    const serviceContract = await this.serviceContractProvider.findOneOrFail(contract);
    if (!(await this.contractualLocationRepo.findOne({ contract }, { projection: { _id: 1 } }))) {
      throw badRequest('Adopt a tender location list before confirming it.');
    }
    await this.serviceContractRepo.persist({ ...serviceContract, locationsConfirmedAt: new Date() });
    return { success: true };
  }
}
