const esbuild = require('esbuild');
const { nodeExternalsPlugin } = require('esbuild-node-externals');
const swc = require('unplugin-swc').default;
const swcOptions = require('./swc.config.cjs');
const { dependencies } = require('./package.json');
const { spawn } = require('child_process');
const { resolve } = require('path');

const worker = process.argv.includes('--worker');
const OUTFILE = worker ? 'dist/worker.mjs' : 'dist/index.mjs';
const ENTRY_POINT = worker ? 'src/worker.ts' : 'src/bootstrap.ts';
const CONFIG_PATH = resolve(process.env.APP_VOLUMES_DIR || './volumes', 'config.json');
const ENV_PATH = resolve(process.env.APP_VOLUMES_DIR || './volumes', '.env');

let serverProcess = null;

// SWC resolves imports into a custom namespace, where esbuild does not watch files automatically.
function watchSwcFiles(plugin) {
  return {
    ...plugin,
    setup(build) {
      return plugin.setup({
        ...build,
        onLoad(options, callback) {
          build.onLoad(options, async (args) => {
            let result;
            try {
              result = await callback(args);
            } catch (error) {
              // Keep failed transforms watched so fixing a syntax error triggers another build.
              return { errors: [{ text: error.message, detail: error }], watchFiles: [args.path] };
            }
            if (!result) return result;
            return {
              ...result,
              watchFiles: [...(result.watchFiles || []), args.path],
            };
          });
        },
      });
    },
  };
}

function escapedRegExp(str) {
  const escapedStr = str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escapedStr}$`);
}

function killServerProcess() {
  if (serverProcess) {
    serverProcess.kill('SIGTERM');
    serverProcess = null;
  }
}

process.on('SIGTERM', () => {
  killServerProcess();
  process.exit();
});
process.on('SIGINT', () => {
  killServerProcess();
  process.exit();
});
process.on('exit', killServerProcess);

const configWatcherPlugin = {
  name: 'config-watcher',
  setup(build) {
    build.onLoad({ filter: escapedRegExp(resolve(__dirname, ENTRY_POINT)) }, () => {
      return {
        watchFiles: [resolve(__dirname, 'package.json'), resolve(__dirname, 'tsconfig.json'), CONFIG_PATH, ENV_PATH],
      };
    });
  },
};

const serverRestartPlugin = {
  name: 'server-restart',
  setup(build) {
    build.onEnd((result) => {
      if (result.errors.length > 0) return; // If bundle fail, not restart.

      if (serverProcess) killServerProcess();

      console.log('🚀 Starting server...');

      serverProcess = spawn('node', [OUTFILE], {
        stdio: 'inherit',
        shell: false,
        env: { NODE_ENV: 'development', ...process.env },
      });
    });
  },
};

async function dev() {
  const ctx = await esbuild.context({
    entryPoints: [ENTRY_POINT],
    bundle: true,
    platform: 'node',
    outfile: OUTFILE,
    format: 'esm',
    external: Object.keys(dependencies).filter((name) => !name.startsWith('@erp-ocr/')),
    plugins: [
      configWatcherPlugin,
      watchSwcFiles(swc.esbuild(swcOptions)),
      nodeExternalsPlugin({ allowList: [/^@erp-ocr\/.+/] }),
      serverRestartPlugin,
    ],
  });

  await ctx.watch({ delay: 500 });
  console.log('👀 Watching for changes...');
}

dev().catch((err) => {
  console.error(err);
  process.exit(1);
});
