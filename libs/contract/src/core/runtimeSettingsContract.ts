import { RuntimeSettings } from '@erp-ocr/schema';
import { A, buildContract } from '@jig-software/trest-core';

import { CoreApiError } from './errors';

export const RuntimeSettingsPatch = RuntimeSettings;
export type RuntimeSettingsPatch = RuntimeSettings;

/** Read or update the persisted runtime settings object. */
export const runtimeSettingsContract = buildContract((c) =>
  c
    .parse((p) => p.error.object(401, CoreApiError).error.object(403, CoreApiError))
    .endpoints({
      getRuntimeSettings: (e) =>
        e
          .method('GET')
          .summary('Get runtime settings')
          .path('/runtime-settings')
          .parse((p) => p.success.object(200, RuntimeSettings)),

      patchRuntimeSettings: (e) =>
        e
          .method('PATCH')
          .summary('Update runtime settings')
          .description('Merges the supplied setting keys into the persisted settings object.')
          .path('/runtime-settings')
          .prepare((p) => p.body.json(RuntimeSettingsPatch).annotate<[patch: A]>())
          .parse((p) => p.success.object(200, RuntimeSettings)),
    }),
);
