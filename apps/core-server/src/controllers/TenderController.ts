import { tenderContract } from '@erp-ocr/contract/core';
import { Controller } from '@jig-software/koa-di';
import { Inject } from '@jig-software/mini-di';

import { assertPermission, requirePrincipal, userPass } from '../auth/accessControl';
import { TenderAiService, TenderJobProgressService } from '../providers';

export class TenderController extends Controller {
  @Inject() declare private tenderJobProgressService: TenderJobProgressService;
  @Inject() declare private tenderAiService: TenderAiService;

  constructor() {
    super();
    this.implement(tenderContract, (r) =>
      r.middlewares(userPass).handlers({
        submitJob: {
          handler: ({ contractId, action }, { file }, ctx) =>
            this.tenderJobProgressService.submit(contractId, file, action, requirePrincipal(ctx)._id),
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
        approveModelFallback: {
          handler: (jobId) => this.tenderJobProgressService.approveModelFallback(jobId),
        },
        rerunJob: {
          handler: (jobId, { action }, ctx) =>
            this.tenderJobProgressService.rerunJob(jobId, action, requirePrincipal(ctx)._id),
        },
        getAiSettings: {
          handler: ({ refresh }) => this.tenderAiService.getSettings(refresh === 'true'),
        },
        setAiModels: {
          handler: (body, ctx) => {
            // A global setting, not OCR work: only settings administrators may change it.
            assertPermission(ctx, 'settings:update');
            return this.tenderAiService.setModels(body);
          },
        },
        adoptJobDraftLocations: {
          handler: (jobId) => this.tenderJobProgressService.adoptJobDraftLocations(jobId),
        },
      }),
    );
  }
}
