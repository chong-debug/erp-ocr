import { tenderContract } from '@erp-ocr/contract/core';
import { Controller } from '@jig-software/koa-di';
import { Inject } from '@jig-software/mini-di';

import { requirePrincipal, userPass } from '../auth/accessControl';
import { TenderJobProgressService } from '../providers';

export class TenderController extends Controller {
  @Inject() declare private tenderJobProgressService: TenderJobProgressService;

  constructor() {
    super();
    this.implement(tenderContract, (r) =>
      r.middlewares(userPass).handlers({
        submitJob: {
          handler: ({ contractId }, { file }, ctx) =>
            this.tenderJobProgressService.submit(contractId, file, requirePrincipal(ctx)._id),
        },
        getJobProgress: {
          handler: (jobId) => this.tenderJobProgressService.getJobProgress(jobId),
        },
        deleteJobProgress: {
          handler: (jobId) => this.tenderJobProgressService.deleteJobProgress(jobId),
        },
        getJobDraftLocations: {
          handler: (jobId) => this.tenderJobProgressService.getJobDraftLocations(jobId),
        },
        patchJobDraftLocations: {
          handler: (jobId, body) => this.tenderJobProgressService.patchJobDraftLocations(jobId, body.locations),
        },
        listJobs: {
          handler: (query) => this.tenderJobProgressService.listJobs(query),
        },
        resumeJob: {
          handler: (jobId) => this.tenderJobProgressService.resumeJob(jobId),
        },
        adoptJobDraftLocations: {
          handler: (jobId) => this.tenderJobProgressService.adoptJobDraftLocations(jobId),
        },
      }),
    );
  }
}
