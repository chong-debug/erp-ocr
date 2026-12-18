import type {
  ContractualLocationGroupsResult,
  ContractualLocationInit,
  ContractualLocationPatch,
  ContractualLocationWithLocationsQuery,
} from '@erp-ocr/contract/core';
import { ContractualLocationRepository, LocationRepository, ServiceContractRepository } from '@erp-ocr/db/core';
import { badRequest, conflict, notFound } from '@erp-ocr/http';
import {
  type ContractualLocation,
  type ContractualLocationWithLocations,
  DEFAULT_GROUP_ID,
  type DraftContractualLocation,
  storedContractualLocation,
  storedLocation,
} from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';
import { objectId } from '@jig-software/zod-bson';
import { ObjectId } from 'bson';
import type { ClientSession, Document, Filter } from 'mongodb';
import { z } from 'zod';

import { containsText } from './containsText';
import { Fs251RecordProvider } from './Fs251RecordProvider';
import { inheritFromContractualLocation, parentOf } from './inheritLocation';
import { ServiceContractProvider } from './ServiceContractProvider';

const DEFAULT_GROUP_SORT = [['contractualCode', 1]] as const;

/** One row of the group aggregation: a contractual location's id and how many sites it has. */
const GroupPageRow = z.object({ _id: objectId(), locationCount: z.number().int() });

/**
 * A contract's adopted location list. A tender job's drafts replace the list; confirming it marks the list final so
 * FS251 records can be accepted automatically. Replacing the list or adding to it clears an earlier confirmation.
 */
export class ContractualLocationProvider {
  @Inject() declare private serviceContractProvider: ServiceContractProvider;
  @Inject() declare private serviceContractRepository: ServiceContractRepository;
  @Inject() declare private contractualLocationRepository: ContractualLocationRepository;
  @Inject() declare private locationRepository: LocationRepository;
  @Inject() declare private fs251RecordProvider: Fs251RecordProvider;

  async find(contract: ObjectId) {
    await this.serviceContractProvider.findOneOrFail(contract);
    // The tender's order: adoption inserts the drafts in reading order, and locations added later follow.
    return this.contractualLocationRepository.find({ contract }, { sort: { _id: 1 } });
  }

  async findOneOrFail(_id: ObjectId) {
    const location = await this.contractualLocationRepository.findOne({ _id });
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
          from: this.locationRepository.collectionName,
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
      this.contractualLocationRepository.count(filter),
      this.contractualLocationRepository.aggregate(pipeline).toArray(),
    ]);
    const page = z.array(GroupPageRow).parse(rows);
    const contractualLocations = await this.contractualLocationRepository.find({
      _id: { $in: page.map((row) => row._id) },
    });
    const sites = await this.locationRepository.find(
      { contract, contractualCode: { $in: contractualLocations.map((location) => location.contractualCode) } },
      { sort: { name: 1, _id: 1 } },
    );
    const byId = new Map(contractualLocations.map((location) => [location._id.toHexString(), location]));
    const groups = page.flatMap(({ _id, locationCount }): ContractualLocationWithLocations[] => {
      const contractualLocation = byId.get(_id.toHexString());
      if (!contractualLocation) return [];
      const locations = sites
        .filter((site) => site.contractualCode === contractualLocation.contractualCode)
        .map((site) => inheritFromContractualLocation(site, contractualLocation));
      return [{ contractualLocation, locationCount, locations }];
    });
    return { totalGroups, groups };
  }

  async create({ contract, ...init }: ContractualLocationInit) {
    const serviceContract = await this.serviceContractProvider.findOneOrFail(contract);
    if (
      await this.contractualLocationRepository.findOne(
        { contract, contractualCode: init.contractualCode },
        // Covered by the { contract, contractualCode } index.
        { projection: { _id: 0, contract: 1 } },
      )
    ) {
      throw conflict(`Contractual location ${init.contractualCode} already exists.`);
    }
    const location = await this.contractualLocationRepository.create(
      storedContractualLocation({
        _id: new ObjectId(),
        groupId: DEFAULT_GROUP_ID,
        contract,
        ...init,
        addressRecord: [],
        geometry: null,
      }),
    );
    await this.serviceContractRepository.persist({ ...serviceContract, locationsConfirmedAt: null });
    return location;
  }

  /** A changed name or code can change FS251 matches, so the contract's records are matched again. */
  async update(_id: ObjectId, patch: ContractualLocationPatch) {
    const location = await this.findOneOrFail(_id);
    const updated = await this.contractualLocationRepository.persist(
      storedContractualLocation({ ...location, ...patch }),
    );
    await this.fs251RecordProvider.rematch(location.contract);
    return updated;
  }

  /** Replace the contract's locations with these drafts, inside the caller's transaction. */
  async replaceWithDrafts(contract: ObjectId, drafts: readonly DraftContractualLocation[], session: ClientSession) {
    const serviceContract = await this.serviceContractProvider.findOneOrFail(contract);
    const now = new Date();
    // The accepted location is saferp's record. What the tender printed (emails, team names, page, warnings) stays on
    // the draft; recipients and teams are saferp contact and team IDs, which erp-ocr does not have yet.
    const locations: ContractualLocation[] = drafts.map((draft) =>
      storedContractualLocation({
        _id: new ObjectId(),
        groupId: draft.groupId || DEFAULT_GROUP_ID,
        contract,
        contractualCode: draft.contractualCode ?? draft.rawData.itemNumber ?? '',
        contractualName: draft.contractualName,
        department: draft.department,
        address: draft.address,
        addressRecord: [],
        region: draft.region,
        geometry: draft.geometry,
        createdAt: now,
        updatedAt: now,
      }),
    );
    await this.contractualLocationRepository.deleteMany({ contract }, { session });
    await this.contractualLocationRepository.insertMany(locations, { session });
    await this.inheritIntoSites(contract, locations, session);
    await this.serviceContractRepository.persist({ ...serviceContract, locationsConfirmedAt: null }, { session });
  }

  /**
   * Store on each site of the contract what it lacks from its contractual location
   * (`inheritFromContractualLocation`), so the site's own record has it, as saferp reads it.
   */
  private async inheritIntoSites(contract: ObjectId, parents: readonly ContractualLocation[], session?: ClientSession) {
    for (const site of await this.locationRepository.find({ contract }, { session })) {
      const inherited = inheritFromContractualLocation(site, parentOf(site, parents));
      if (inherited !== site) await this.locationRepository.persist(storedLocation(inherited), { session });
    }
  }

  async confirm(contract: ObjectId) {
    const serviceContract = await this.serviceContractProvider.findOneOrFail(contract);
    if (!(await this.contractualLocationRepository.findOne({ contract }, { projection: { _id: 1 } }))) {
      throw badRequest('Adopt a tender location list before confirming it.');
    }
    await this.serviceContractRepository.persist({ ...serviceContract, locationsConfirmedAt: new Date() });
    // Automatic acceptance needs a confirmed list, so confirming matches the FS251 records again.
    await this.fs251RecordProvider.rematch(contract);
    return { success: true };
  }
}
