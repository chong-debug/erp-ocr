import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

import swcOptions from './swc.config.cjs';

export default defineConfig({
  // esbuild cannot emit decorator metadata, which mini-di's `@Inject()` relies on.
  plugins: [swc.vite(swcOptions)],
  test: {
    include: ['test/**/*.test.ts'],
    setupFiles: ['reflect-metadata'],
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
