import { container } from '@jig-software/mini-di';
import { MONGO_CLIENT } from '@jig-software/mongo-di';
import { MongoClient } from 'mongodb';

import { App } from './App';
import { JobService } from './providers/JobService';

/** Called only for an explicit shutdown, so lifecycle startup retries keep a usable Mongo client. */
export async function stopApp(app: App): Promise<void> {
  if (app.koaApp.server.listening) {
    await new Promise<void>((resolve, reject) => app.koaApp.server.close((err) => (err ? reject(err) : resolve())));
  }
  await app.stop();
  await (await container.resolve(JobService)).close();
  const client = await container.resolve<MongoClient>(MONGO_CLIENT());
  await client.close();
}
