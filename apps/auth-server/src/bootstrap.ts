import { join } from 'node:path';

import { ConfigDI } from '@jig-software/config-di';

import { AppConfig } from './config';
import { createApp } from './setup';
import { stopApp } from './shutdown';

async function bootstrap() {
  const app = await createApp({
    config: ConfigDI.config(AppConfig, { configPath: join(process.env.APP_VOLUMES_DIR || './volumes', 'config.json') }),
  });
  let stopping = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (stopping) return;
    stopping = true;
    console.info(`${signal} received, shutting down.`);
    stopApp(app).then(
      () => process.exit(0),
      (err) => {
        console.error(err);
        process.exit(1);
      },
    );
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  process.on('unhandledRejection', console.error);
  await app.start();
}

bootstrap().catch((err) => {
  console.error(err);
  process.exit(1);
});
