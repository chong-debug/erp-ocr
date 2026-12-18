import { type NavigateOptions, useNavigate, useRouter } from '@tanstack/react-router';
import { type MouseEvent, useCallback } from 'react';

/**
 * The dashboard's `useNavigateForLinkEvent`: a left click goes to the target in this tab, a right click opens it in a
 * new one instead of the browser menu.
 */
export function useNavigateForLinkEvent() {
  const navigate = useNavigate();
  const router = useRouter();
  const navigateForLinkEvent = useCallback(
    (to: NavigateOptions, e: MouseEvent<HTMLElement>) => {
      if (e.type === 'contextmenu') {
        e.preventDefault();
        window.open(router.buildLocation(to).href, '_blank', 'noopener,noreferrer');
        return;
      }
      void navigate(to);
    },
    [navigate, router],
  );
  return { navigateForLinkEvent };
}
