import { JobClient } from '@erp-ocr/jobs';
import { Logger } from '@jig-software/logger';
import { Inject } from '@jig-software/mini-di';
import { MONGO_CLIENT } from '@jig-software/mongo-di';
import { MongoClient } from 'mongodb';

import { AppConfig } from '../config';

/** Producer connection only; HTTP processes never start job processing. */
export class JobService {
  @Inject() declare private appConfig: AppConfig;
  @Inject() declare private logger: Logger;
  @Inject(MONGO_CLIENT()) declare private mongoClient: MongoClient;
  private client?: Promise<JobClient>;

  get(): Promise<JobClient> {
    return (this.client ??= JobClient.connect(
      this.mongoClient.db(this.appConfig.databaseName, { timeoutMS: this.appConfig.mongoTimeoutMS }),
      this.logger,
      this.appConfig.jobs,
    ).catch((error: unknown) => {
      this.client = undefined;
      throw error;
    }));
  }

  async close(): Promise<void> {
    await (await this.client)?.close();
    this.client = undefined;
  }
}
