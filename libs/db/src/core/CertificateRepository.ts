import { Certificate } from '@erp-ocr/schema';
import { Repository } from '@jig-software/mongo-orm';

/** saferp `CertificateRepository`: one certificate per certificate attachment. */
export const CertificateRepository = Repository.extend('CertificateRepository', {
  schema: Certificate,
  autoTimestamps: { createTimestampKey: 'createdAt', updateTimestampKey: 'updatedAt' },
  indexes: [{ spec: { attachment: 1 } }],
});
export type CertificateRepository = Repository.infer<typeof CertificateRepository>;
