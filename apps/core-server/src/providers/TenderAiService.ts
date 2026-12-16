import type { TenderAiModelsBody, TenderAiSettingsResult } from '@erp-ocr/contract/core';
import { badRequest } from '@erp-ocr/http';
import type { TenderJobAction, TenderJobModels } from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';

import { type ModelInfo, modelPrices, OpenRouterError, OpenRouterService } from '../fs251/openRouter';
import { RuntimeSettingsService } from './RuntimeSettingsService';

const option = (model: ModelInfo) => ({ id: model.id, name: model.name ?? model.id, ...modelPrices(model) });

/**
 * The tender models, as in the SAIF OCR PoC: a discovery model, which may be text-only, finds schedule pages; an
 * extraction model, which must read images, reads the rows. Both are shared settings.
 */
export class TenderAiService {
  @Inject() declare private openRouterService: OpenRouterService;
  @Inject() declare private runtimeSettingsService: RuntimeSettingsService;

  /** The models are listed only when a key is configured; a catalog failure is reported, not thrown. */
  async getSettings(refresh = false): Promise<TenderAiSettingsResult> {
    const settings = await this.runtimeSettingsService.current();
    const configured = this.openRouterService.configured;
    let discoveryModels: TenderAiSettingsResult['discoveryModels'] = [];
    let extractionModels: TenderAiSettingsResult['extractionModels'] = [];
    let error: string | null = null;
    if (configured) {
      try {
        discoveryModels = (await this.openRouterService.models(false, refresh)).map(option);
        extractionModels = (await this.openRouterService.models(true)).map(option);
      } catch (failure) {
        error = failure instanceof OpenRouterError ? failure.message : 'The OpenRouter model list is unavailable.';
      }
    }
    return {
      configured,
      discoveryModel: settings.tenderDiscoveryModel ?? null,
      extractionModel: settings.tenderExtractionModel ?? null,
      discoveryModels,
      extractionModels,
      allowedFamilies: [...this.openRouterService.allowedFamilies],
      budget: await this.openRouterService.budget(),
      error,
    };
  }

  /** Choose listed models, or clear one with null; a field left out keeps its choice. */
  async setModels({ discoveryModel, extractionModel }: TenderAiModelsBody): Promise<TenderAiSettingsResult> {
    await this.check(async () => {
      if (discoveryModel) await this.openRouterService.model(discoveryModel, false);
      if (extractionModel) await this.openRouterService.model(extractionModel, true);
    });
    await this.runtimeSettingsService.update({
      ...(discoveryModel !== undefined && { tenderDiscoveryModel: discoveryModel }),
      ...(extractionModel !== undefined && { tenderExtractionModel: extractionModel }),
    });
    return this.getSettings();
  }

  /**
   * The models a paid job runs with, checked now so the job does not start without them. A `parse` job is paid only
   * with `autoExtract`. `overrides` replace the shared choices, for the command line and for re-runs of a job that
   * had models. With `firstListed`, a model still unchosen is the first one listed, so a re-run does not need the
   * shared settings.
   */
  async modelsFor(
    action: TenderJobAction,
    overrides: Partial<TenderJobModels> = {},
    { firstListed = false, autoExtract = false }: { firstListed?: boolean; autoExtract?: boolean } = {},
  ): Promise<TenderJobModels> {
    if (action === 'parse' && !autoExtract) return { discovery: null, extraction: null };
    if (!this.openRouterService.configured) {
      throw badRequest('OpenRouter is not configured: set OPENROUTER_API_KEY for core-server.');
    }
    const settings = await this.runtimeSettingsService.current();
    const first = async (needsImages: boolean) =>
      firstListed ? this.check(async () => (await this.openRouterService.models(needsImages))[0]?.id ?? null) : null;
    const extraction = overrides.extraction ?? settings.tenderExtractionModel ?? (await first(true));
    const discovery = overrides.discovery ?? settings.tenderDiscoveryModel ?? (await first(false));
    if (!extraction) throw badRequest('Choose a tender extraction model first. No paid request was made.');
    if (!discovery) {
      throw badRequest('Choose a tender discovery model first. No paid request was made.');
    }
    await this.check(async () => {
      await this.openRouterService.model(discovery, false);
      await this.openRouterService.model(extraction, true);
    });
    return { discovery, extraction };
  }

  private async check<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (failure) {
      if (failure instanceof OpenRouterError) throw badRequest(failure.message);
      throw failure;
    }
  }
}
