import { fileURLToPath } from 'node:url';

import { lingui } from '@lingui/vite-plugin';
import { defineConfig } from 'vitest/config';

// Pure function tests use the same native message macro transform as the app.
export default defineConfig({
  plugins: [
    lingui({ configPath: fileURLToPath(new URL('./lingui.config.ts', import.meta.url)), macroTransform: true }),
  ],
  test: {
    include: ['test/**/*.test.ts'],
  },
});
