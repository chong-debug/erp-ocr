import { type NavigateOptions, useCanGoBack, useNavigate, useRouter } from '@tanstack/react-router';
import { useCallback } from 'react';

/**
 * The dashboard's detail-page back: the previous page, as `navigate(-1)`. A page opened in a new tab has none, so it
 * goes to `fallback`, the list the page belongs to.
 */
export function useBack(fallback: NavigateOptions) {
  const router = useRouter();
  const navigate = useNavigate();
  const canGoBack = useCanGoBack();
  return useCallback(() => {
    if (canGoBack) router.history.back();
    else void navigate(fallback);
  }, [canGoBack, router, navigate, fallback]);
}
