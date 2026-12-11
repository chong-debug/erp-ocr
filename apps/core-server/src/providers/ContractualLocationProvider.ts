import { ContractualLocationRepository, ServiceContractRepository } from '@erp-ocr/db/core';
import { badRequest } from '@erp-ocr/http';
import type { ContractualLocation, DraftContractualLocation } from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';
import { ObjectId } from 'bson';
import type { ClientSession } from 'mongodb';

import { ServiceContractProvider } from './ServiceContractProvider';

/**
 * A contract's adopted location list. A tender job's drafts replace the list; confirming it marks the list final so
 * FS251 matching can start. Replacing the list clears an earlier confirmation.
 */
export class ContractualLocationProvider {
  @Inject() declare private serviceContractProvider: ServiceContractProvider;
  @Inject() declare private serviceContractRepo: ServiceContractRepository;
  @Inject() declare private contractualLocationRepo: ContractualLocationRepository;

  async find(contract: ObjectId) {
    await this.serviceContractProvider.findOneOrFail(contract);
    return this.contractualLocationRepo.find({ contract }, { sort: { contractualCode: 1, _id: 1 } });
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
      region: draft.region,
      district: draft.district,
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
