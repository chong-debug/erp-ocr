const esbuild = require('esbuild');
const { nodeExternalsPlugin } = require('esbuild-node-externals');

// dist/index.mjs: the migrator's commands (src/main.ts).
esbuild
  .build({
    entryPoints: { index: 'src/main.ts' },
    bundle: true,
    platform: 'node',
    outdir: 'dist',
    outExtension: { '.js': '.mjs' },
    format: 'esm',
    plugins: [nodeExternalsPlugin({ allowList: [/^@erp-ocr\/.+/] })],
  })
  .catch(() => process.exit(1));
