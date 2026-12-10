import { RuntimeSettingsRepository } from '@erp-ocr/db/shared';
import type { RuntimeSettings, RuntimeSettingsDoc } from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';

const DOCUMENT_ID = 'runtime' as const;

/** Persistent settings that can be changed without restarting the API. */
export class RuntimeSettingsService {
  @Inject()
  declare private runtimeSettingsRepo: RuntimeSettingsRepository;

  async current(): Promise<RuntimeSettings> {
    const doc = await this.runtimeSettingsRepo.findOne({ _id: DOCUMENT_ID });
    return doc?.settings ?? {};
  }

  /** Seed the settings document once; configured defaults never overwrite persisted runtime changes. */
  async ensureInitialized(settings: RuntimeSettings): Promise<void> {
    if (await this.runtimeSettingsRepo.findOne({ _id: DOCUMENT_ID }, { projection: { _id: 1 } })) return;
    await this.runtimeSettingsRepo.create({ _id: DOCUMENT_ID, settings });
  }

  async update(patch: RuntimeSettings): Promise<RuntimeSettings> {
    const current = await this.runtimeSettingsRepo.findOne({ _id: DOCUMENT_ID });
    const settings = { ...current?.settings, ...patch };
    if (!current) {
      await this.runtimeSettingsRepo.create({ _id: DOCUMENT_ID, settings });
      return settings;
    }

    const updated: RuntimeSettingsDoc = { ...current, settings };
    await this.runtimeSettingsRepo.persist(updated);
    return updated.settings;
  }
}
