import type { CertificateInitFields } from '@erp-ocr/contract/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { coreServerClient, unwrap } from '../../lib/core-server/client';
import { locationKeys } from '../fetch/use-locations';

/** The certificate the 新增 FS251 dialog sends: saferp's `CertificateInitFields` data, and its file. */
export interface CertificateInit {
  data: CertificateInitFields['data'];
  updateLocationFs251Deadline: boolean;
  file: File;
}

/**
 * The 新增 FS251 dialog's commands: read a file with local OCR to fill the form, and add the certificate. Adding one
 * refreshes the sites, since it lists under its site and may set the site's FS251 expiry date.
 */
export function useCertificateActions() {
  const queryClient = useQueryClient();
  const read = useMutation({
    mutationFn: (file: File) => unwrap(coreServerClient.certificate.actions.readCertificate({ file })),
  });
  const create = useMutation({
    mutationFn: ({ data, updateLocationFs251Deadline, file }: CertificateInit) =>
      unwrap(
        coreServerClient.certificate.actions.createCertificate(
          { data, updateLocationFs251Deadline: updateLocationFs251Deadline ? 'true' : 'false' },
          { file },
        ),
      ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: locationKeys.all }),
  });
  return {
    readCertificate: read.mutateAsync,
    isReading: read.isPending,
    readError: read.error,
    resetRead: read.reset,
    createCertificate: create.mutateAsync,
    isCreating: create.isPending,
    createError: create.error,
  };
}
