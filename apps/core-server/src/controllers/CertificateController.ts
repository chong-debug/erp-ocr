import { certificateContract } from '@erp-ocr/contract/core';
import { Controller } from '@jig-software/koa-di';
import { Inject } from '@jig-software/mini-di';

import { requirePrincipal, userPass } from '../auth/accessControl';
import { CertificateProvider } from '../providers';

/** The 新增 FS251 dialog's endpoints: read an FS251 file to fill it, then add the certificate to a site. */
export class CertificateController extends Controller {
  @Inject() declare private certificateProvider: CertificateProvider;

  constructor() {
    super();
    this.implement(certificateContract, (r) =>
      r.middlewares(userPass).handlers({
        createCertificate: {
          handler: (fields, { file }, ctx) => this.certificateProvider.create(fields, file, requirePrincipal(ctx)._id),
        },
        readCertificate: {
          handler: ({ file }) => this.certificateProvider.read(file),
        },
      }),
    );
  }
}
