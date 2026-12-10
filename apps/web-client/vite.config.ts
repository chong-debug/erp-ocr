import { fileURLToPath } from 'node:url';

import { lingui } from '@lingui/vite-plugin';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import unocss from 'unocss/vite';
import { defineConfig, loadEnv } from 'vite';

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), '');
  return {
    // tanstackRouter must precede react() — it rewrites route files before JSX.
    plugins: [
      tanstackRouter({ target: 'react', autoCodeSplitting: true, quoteStyle: 'single', semicolons: true }),
      lingui({
        configPath: fileURLToPath(new URL('./lingui.config.ts', import.meta.url)),
        macroTransform: true,
        failOnMissing: 'catalog',
        failOnCompileError: true,
      }),
      react(),
      unocss(),
    ],
    server: {
      host: '127.0.0.1',
      port: Number(env.VITE_PORT) || 5180,
      strictPort: true,
      proxy: {
        // Standalone SAIF OCR PoC. It accepts only same-origin requests, so the browser Origin is dropped here.
        '/poc-api': {
          target: env.OCR_POC_TARGET || 'http://127.0.0.1:4317',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/poc-api/, '/api'),
          configure: (proxy) => {
            proxy.on('proxyReq', (proxyReq) => proxyReq.removeHeader('origin'));
          },
        },
        '/api/v1/auth/me': { target: env.API_TARGET || 'http://127.0.0.1:3100', changeOrigin: true },
        '/api/v1/auth': { target: env.AUTH_TARGET || 'http://127.0.0.1:3101', changeOrigin: true },
        '/api': { target: env.API_TARGET || 'http://127.0.0.1:3100', changeOrigin: true },
      },
    },
  };
});
