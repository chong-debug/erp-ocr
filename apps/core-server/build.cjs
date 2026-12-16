const esbuild = require('esbuild');
const { nodeExternalsPlugin } = require('esbuild-node-externals');
const swc = require('unplugin-swc').default;
const swcOptions = require('./swc.config.cjs');
const { dependencies } = require('./package.json');

esbuild
  .build({
    entryPoints: {
      index: 'src/bootstrap.ts',
      worker: 'src/worker.ts',
      'provision-user': 'src/provision-user.ts',
      'cleanup-orphan-accounts': 'src/cleanup-orphan-accounts.ts',
      'tender-ai': 'src/tender-ai.ts',
    },
    bundle: true,
    platform: 'node',
    outdir: 'dist',
    outExtension: { '.js': '.mjs' },
    format: 'esm',
    // SWC uses a virtual namespace; keep runtime packages external there as well as in file modules.
    external: Object.keys(dependencies).filter((name) => !name.startsWith('@erp-ocr/')),
    plugins: [swc.esbuild(swcOptions), nodeExternalsPlugin({ allowList: [/^@erp-ocr\/.+/] })],
  })
  .catch(() => process.exit(1));
