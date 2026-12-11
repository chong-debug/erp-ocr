import { userFileContract } from '@erp-ocr/contract/core';
import { Controller } from '@jig-software/koa-di';
import { Inject } from '@jig-software/mini-di';
import { createFileOutput } from '@jig-software/trest-core';

import { requirePermission } from '../auth/accessControl';
import { UserFileProvider } from '../providers';

export class UserFileController extends Controller {
  @Inject() declare private userFileProvider: UserFileProvider;

  constructor() {
    super();
    this.implement(userFileContract, (r) =>
      r.handlers({
        downloadUserFile: {
          middlewares: [requirePermission('documents:read')],
          handler: async (_id) => {
            const { userFile, stream } = await this.userFileProvider.openDownloadStream(_id);
            return createFileOutput(stream, userFile.filename, 'inline', userFile.contentType);
          },
        },
      }),
    );
  }
}
