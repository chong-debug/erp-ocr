import {
  certificateContract,
  contractualLocationContract,
  fs251Contract,
  locationContract,
  serviceContractContract,
  tenderContract,
  userFileContract,
} from '@erp-ocr/contract/core';
import { buildTRestClients } from '@jig-software/trest-client';

import { BASE } from '../../api/base';
import { attachApiErrorContext } from '../../api/errors';
import { authInterceptor } from '../auth/client';

/** core-server clients for the OCR pages, keyed like the dashboard's `saiferpServerClient`. */
export const coreServerClient = buildTRestClients(
  {
    serviceContracts: serviceContractContract,
    contractualLocation: contractualLocationContract,
    location: locationContract,
    certificate: certificateContract,
    fs251: fs251Contract,
    tender: tenderContract,
    userFiles: userFileContract,
  },
  (c) => c.baseUrl(BASE).interceptors(authInterceptor),
);

type ActionResult<T> = Promise<([unknown, null] | [null, T]) & { ctx: { url: URL; response?: Response } }>;

/** Throw tREST failures with request context so query and mutation errors render through `ApiErrorMessage`. */
export async function unwrap<T>(pending: ActionResult<T>): Promise<T> {
  const res = await pending;
  const [error, result] = res;
  if (error) throw attachApiErrorContext(error, res.ctx);
  return result as T;
}

/** Uploaded files open in a new tab, so they are plain same-origin links that carry the session cookie. */
export const userFileUrl = (fileId: string) => `${BASE}/user-files/${fileId}/content`;

/** Opens an uploaded PDF at one page; browsers ignore the fragment for images. */
export const userFilePageUrl = (fileId: string, page: number) => `${userFileUrl(fileId)}#page=${page}`;

/** The contract's FS251 audit export, downloaded through a plain link like an uploaded file. */
export const fs251ExportUrl = (contractId: string) => `${BASE}/fs251/export?${new URLSearchParams({ contractId })}`;
