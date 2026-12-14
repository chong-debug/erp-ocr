import type { Fs251VisionSettingsResult } from '@erp-ocr/contract/core';
import { badRequest } from '@erp-ocr/http';
import { Inject } from '@jig-software/mini-di';

import { OpenRouterError, OpenRouterService } from '../fs251/openRouter';
import { RuntimeSettingsService } from './RuntimeSettingsService';

/** The FS251 vision model choice and the OpenRouter key's funds. */
export class Fs251VisionService {
  @Inject() declare private openRouterService: OpenRouterService;
  @Inject() declare private runtimeSettingsService: RuntimeSettingsService;

  /** The models are listed only when a key is configured; a catalog failure is reported, not thrown. */
  async getVisionSettings(): Promise<Fs251VisionSettingsResult> {
    const model = (await this.runtimeSettingsService.current()).fs251VisionModel ?? null;
    const configured = this.openRouterService.configured;
    let models: Fs251VisionSettingsResult['models'] = [];
    let error: string | null = null;
    if (configured) {
      try {
        models = (await this.openRouterService.visionModels()).map(({ id, name }) => ({ id, name: name ?? id }));
      } catch (failure) {
        error = failure instanceof OpenRouterError ? failure.message : 'The OpenRouter model list is unavailable.';
      }
    }
    return { configured, model, models, budget: await this.openRouterService.budget(), error };
  }

  /** Choose a listed model, or clear the choice with null. */
  async setVisionModel(model: string | null): Promise<Fs251VisionSettingsResult> {
    if (model !== null) {
      try {
        await this.openRouterService.visionModel(model);
      } catch (failure) {
        if (failure instanceof OpenRouterError) throw badRequest(failure.message);
        throw failure;
      }
    }
    await this.runtimeSettingsService.update({ fs251VisionModel: model });
    return this.getVisionSettings();
  }
}
