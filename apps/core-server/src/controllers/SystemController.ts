import { ReadyResponse, systemContract } from '@erp-ocr/contract/shared';
import { health } from '@erp-ocr/http';
import { Controller } from '@jig-software/koa-di';
import { Logger } from '@jig-software/logger';
import { Inject } from '@jig-software/mini-di';
import { MONGO_CLIENT } from '@jig-software/mongo-di';
import { ServerHttpException } from '@jig-software/trest-koa-server';
import { MongoClient } from 'mongodb';

export class SystemController extends Controller {
  @Inject()
  declare protected logger: Logger;

  @Inject(MONGO_CLIENT())
  declare private mongoClient: MongoClient;

  constructor() {
    super();
    this.logger.setTag(this.constructor.name);
    this.implement(systemContract, (r) =>
      r.handlers({
        checkHealth: health,
        checkReady: async () => {
          const mongo = await this.mongoClient
            .db('admin')
            .command({ ping: 1 })
            .then(() => 'up' as const)
            .catch(() => 'down' as const);
          if (mongo === 'down') {
            throw new ServerHttpException<Record<number, ReadyResponse>>(503, { status: 'degraded', mongo });
          }
          return { status: 'ok', mongo } satisfies ReadyResponse;
        },
      }),
    );
  }
}
