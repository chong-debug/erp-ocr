import type { ServiceContractInit } from '@erp-ocr/contract/core';
import { ServiceContractRepository } from '@erp-ocr/db/core';
import { conflict, notFound } from '@erp-ocr/http';
import type { ServiceContract } from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';
import type { ObjectId } from 'bson';

/** Common service contract operations, following saferp `ServiceContractProvider`. */
export class ServiceContractProvider {
  @Inject() declare private serviceContractRepository: ServiceContractRepository;

  find() {
    return this.serviceContractRepository.find({}, { sort: { jobNumber: 1, _id: 1 } });
  }

  async create(init: ServiceContractInit) {
    const jobNumber = init.jobNumber.trim();
    if (await this.serviceContractRepository.findOne({ jobNumber }, { projection: { _id: 1 } })) {
      throw conflict(`Service contract "${jobNumber}" already exists.`);
    }
    return this.serviceContractRepository.create({ jobNumber, name: init.name.trim(), locationsConfirmedAt: null });
  }

  async findOneOrFail(_id: ObjectId): Promise<ServiceContract> {
    const contract = await this.serviceContractRepository.findOne({ _id });
    if (!contract) throw notFound('service contract', _id.toHexString());
    return contract;
  }
}
