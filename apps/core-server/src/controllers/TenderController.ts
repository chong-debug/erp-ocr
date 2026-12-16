import { tenderContract } from '@erp-ocr/contract/core';
import { Controller } from '@jig-software/koa-di';
import { Inject } from '@jig-software/mini-di';

import { assertPermission, requirePrincipal, userPass } from '../auth/accessControl';
import { TenderAiService, TenderJobProgressService, TenderKeywordService } from '../providers';

export class TenderController extends Controller {
  @Inject() declare private tenderJobProgressService: TenderJobProgressService;
  @Inject() declare private tenderAiService: TenderAiService;
  @Inject() declare private tenderKeywordService: TenderKeywordService;

  constructor() {
    super();
    this.implement(tenderContract, (r) =>
      r.middlewares(userPass).handlers({
        submitJob: {
          handler: ({ contractId, action, autoExtract }, { file }, ctx) =>
            this.tenderJobProgressService.submit(contractId, file, action, requirePrincipal(ctx)._id, {
              autoExtract: autoExtract === 'true',
            }),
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
          handler: (jobId, body, ctx) => this.tenderJobProgressService.rerunJob(jobId, body, requirePrincipal(ctx)._id),
        },
        getJobPages: {
          handler: (jobId) => this.tenderJobProgressService.getJobPages(jobId),
        },
        listKeywords: {
          handler: () => this.tenderKeywordService.list(),
        },
        addKeyword: {
          handler: (body) => this.tenderKeywordService.add(body),
        },
        removeKeyword: {
          handler: (body) => this.tenderKeywordService.remove(body),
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
