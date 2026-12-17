import { Readable } from 'node:stream';

import { fs251Contract } from '@erp-ocr/contract/core';
import { Controller } from '@jig-software/koa-di';
import { Inject } from '@jig-software/mini-di';
import { createFileOutput } from '@jig-software/trest-core';
import { EJSON } from 'bson';

import { assertPermission, requirePrincipal, userPass } from '../auth/accessControl';
import { Fs251JobProgressService, Fs251RecordProvider, Fs251VisionService } from '../providers';

/** A file name for the export, from the contract's job number. */
const exportName = (jobNumber: string) => `${jobNumber.replace(/[^\w.-]+/g, '_') || 'contract'}-fs251-audit.json`;

export class Fs251Controller extends Controller {
  @Inject() declare private fs251JobProgressService: Fs251JobProgressService;
  @Inject() declare private fs251RecordProvider: Fs251RecordProvider;
  @Inject() declare private fs251VisionService: Fs251VisionService;

  constructor() {
    super();
    this.implement(fs251Contract, (r) =>
      r.middlewares(userPass).handlers({
        submitJob: {
          handler: ({ contractId, mode }, { file }, ctx) =>
            this.fs251JobProgressService.submit(contractId, file, mode, requirePrincipal(ctx)._id),
        },
        listJobs: {
          handler: (query) => this.fs251JobProgressService.listJobs(query),
        },
        getJobProgress: {
          handler: (jobId) => this.fs251JobProgressService.getJobProgress(jobId),
        },
        resumeJob: {
          handler: (jobId) => this.fs251JobProgressService.resumeJob(jobId),
        },
        deleteJobProgress: {
          handler: (jobId) => this.fs251JobProgressService.deleteJobProgress(jobId),
        },
        listRecords: {
          handler: ({ contractId }) => this.fs251RecordProvider.listRecords(contractId),
        },
        decideRecord: {
          handler: (_id, { action, contractualLocation, type, note }, ctx) =>
            this.fs251RecordProvider.decide(_id, {
              action,
              contractualLocation: contractualLocation ?? null,
              type: type ?? null,
              note,
              decidedBy: requirePrincipal(ctx)._id,
            }),
        },
        correctRecord: {
          handler: (_id, body, ctx) => this.fs251RecordProvider.correct(_id, body, requirePrincipal(ctx)._id),
        },
        selectRecordGeography: {
          handler: (_id, { evidenceId, candidateId }) =>
            this.fs251RecordProvider.selectGeography(_id, evidenceId, candidateId),
        },
        exportRecords: {
          handler: async ({ contractId }) => {
            const data = await this.fs251RecordProvider.exportContract(contractId);
            // Relaxed EJSON writes ObjectIds and dates as plain JSON values.
            const body = JSON.stringify(EJSON.serialize(data, { relaxed: true }), null, 2);
            return createFileOutput(
              Readable.from([body]),
              exportName(data.contract.jobNumber),
              'attachment',
              'application/json',
            );
          },
        },
        getVisionSettings: {
          handler: () => this.fs251VisionService.getVisionSettings(),
        },
        setVisionModel: {
          handler: ({ model }, ctx) => {
            // A global setting, not OCR work: only settings administrators may change it.
            assertPermission(ctx, 'settings:update');
            return this.fs251VisionService.setVisionModel(model);
          },
        },
      }),
    );
  }
}
