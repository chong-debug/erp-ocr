import type { AuthApiErrorCode } from '@erp-ocr/contract/auth';
import type { CoreApiErrorCode } from '@erp-ocr/contract/core';
import { useLingui } from '@lingui/react/macro';
import { useState } from 'react';

import { apiErrorDiagnostics, apiErrorMessageText, apiErrorView } from '../api/errors';

export function ApiErrorMessage({ error }: { error: unknown }) {
  const { t } = useLingui();
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const view = apiErrorView(error);

  const httpMessage = (status: number) => {
    switch (status) {
      case 400:
        return t`The request is invalid.`;
      case 401:
        return t`Authentication is required.`;
      case 403:
        return t`You do not have permission to do that.`;
      case 404:
        return t`The requested item could not be found.`;
      case 409:
        return t`This request conflicts with the current state.`;
      case 413:
        return t`The request is too large.`;
      case 429:
        return t`Too many attempts. Try again later.`;
      default:
        return status >= 500
          ? t`The service encountered a problem. Try again later.`
          : t`The request could not be completed.`;
    }
  };

  const applicationMessages: Record<AuthApiErrorCode | CoreApiErrorCode, string> = {
    'auth.invalid_credentials': t`The username or password is incorrect.`,
    'auth.session_expired': t`Your session has expired. Sign in again.`,
    'auth.local_account_exists': t`A local account with this username already exists.`,
    'auth.provisioning_request_conflict': t`This provisioning request ID was already used with different details.`,
    'core.username_already_exists': t`That username is already in use.`,
    'core.provisioning_request_conflict': t`This provisioning request ID was already used with different details.`,
    'core.profile_already_linked': t`An application profile already exists for this identity.`,
    'core.last_active_global_administrator': t`You cannot remove the last active global administrator.`,
    'core.self_user_removal': t`You cannot deactivate or delete your own user.`,
  };
  const administratorMessage = t`The app could not prepare the request or understand the server response. Contact your system administrator for help.`;
  const message = apiErrorMessageText(view, {
    http: httpMessage,
    application: (code, status) => applicationMessages[code] ?? httpMessage(status),
    network: t`The server could not be reached. Check your connection and try again.`,
    administrator: administratorMessage,
    unknown: t`The request could not be completed. Contact your system administrator for help.`,
  });

  const copyError = async () => {
    const diagnostics = apiErrorDiagnostics(error);
    const lines = [
      `${t`Message`}: ${message}`,
      `${t`Error category`}: ${diagnostics.category}`,
      ...(diagnostics.path ? [`${t`Path`}: ${diagnostics.path}`] : []),
      ...(diagnostics.status ? [`${t`HTTP status`}: ${diagnostics.status}`] : []),
      ...(diagnostics.code ? [`${t`Error code`}: ${diagnostics.code}`] : []),
      ...(diagnostics.correlationId ? [`${t`Correlation ID`}: ${diagnostics.correlationId}`] : []),
    ];

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
  };

  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-2 text-md">
      <span>{message}</span>
      <button
        type="button"
        onClick={() => void copyError()}
        className="inline-flex items-center gap-1.5 border-0 bg-transparent p-0 text-sm text-fg-muted underline cursor-pointer"
      >
        <span
          aria-hidden="true"
          className={
            copyState === 'copied'
              ? 'i-tabler-clipboard-check'
              : copyState === 'failed'
                ? 'i-tabler-clipboard-x'
                : 'i-tabler-clipboard'
          }
        />
        {t`Copy error details`}
      </button>
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {copyState === 'copied' ? t`Copied` : copyState === 'failed' ? t`Could not copy error details.` : ''}
      </span>
    </div>
  );
}
