import { tenderContract } from '@erp-ocr/contract/core';
import { Controller } from '@jig-software/koa-di';
import { Inject } from '@jig-software/mini-di';

import { requirePermission, requirePrincipal } from '../auth/accessControl';
import { TenderJobProgressService } from '../providers';

export class TenderController extends Controller {
  @Inject() declare private tenderJobProgressService: TenderJobProgressService;

  constructor() {
    super();
    this.implement(tenderContract, (r) =>
      r.handlers({
        submitJob: {
          middlewares: [requirePermission('documents:write')],
          handler: ({ contractId }, { file }, ctx) =>
            this.tenderJobProgressService.submit(contractId, file, requirePrincipal(ctx)._id),
        },
        getJobProgress: {
          middlewares: [requirePermission('documents:read')],
          handler: (jobId) => this.tenderJobProgressService.getJobProgress(jobId),
        },
        deleteJobProgress: {
          middlewares: [requirePermission('documents:write')],
          handler: (jobId) => this.tenderJobProgressService.deleteJobProgress(jobId),
        },
        getJobDraftLocations: {
          middlewares: [requirePermission('documents:read')],
          handler: (jobId) => this.tenderJobProgressService.getJobDraftLocations(jobId),
        },
        patchJobDraftLocations: {
          middlewares: [requirePermission('documents:write')],
          handler: (jobId, body) => this.tenderJobProgressService.patchJobDraftLocations(jobId, body.locations),
        },
        listJobs: {
          middlewares: [requirePermission('documents:read')],
          handler: (query) => this.tenderJobProgressService.listJobs(query),
        },
        resumeJob: {
          middlewares: [requirePermission('documents:write')],
          handler: (jobId) => this.tenderJobProgressService.resumeJob(jobId),
        },
        adoptJobDraftLocations: {
          middlewares: [requirePermission('documents:write')],
          handler: (jobId) => this.tenderJobProgressService.adoptJobDraftLocations(jobId),
        },
      }),
    );
  }
}
