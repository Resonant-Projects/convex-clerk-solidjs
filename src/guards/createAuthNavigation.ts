import { type Accessor, createMemo } from 'solid-js';
import { useConvexAuth } from '../index.js';
import { toSafeRedirectPath } from './redirect.js';
import type { GuardAuthState, GuardRouterAdapter } from './types.js';

/**
 * Navigation helpers returned by `createAuthNavigation` and `useAuthNavigation`.
 */
export interface AuthNavigationResult {
  navigateWithAuth: (
    path: string,
    requireAuth?: boolean,
    signInPath?: string,
  ) => void;
  redirectAfterAuth: (fallbackPath?: string) => void;
  isAuthenticated: Accessor<boolean>;
}

function extractSearchString(router: GuardRouterAdapter): string {
  if (router.getSearch) {
    return router.getSearch();
  }
  const current = router.getCurrentPath();
  const queryStart = current.indexOf('?');
  return queryStart >= 0 ? current.slice(queryStart) : '';
}

/**
 * Router-agnostic auth-aware navigation factory (SSR-safe, reads search params
 * via the router adapter rather than `window.location`).
 *
 * @param router - Navigation and current-path adapter
 * @param useAuthState - Auth state reader hook (default: `useConvexAuth`)
 * @returns `navigateWithAuth`, `redirectAfterAuth`, and `isAuthenticated` accessor
 */
export function createAuthNavigation(
  router: GuardRouterAdapter,
  useAuthState: () => GuardAuthState = useConvexAuth,
): AuthNavigationResult {
  const readAuth = createMemo(() => useAuthState());

  const navigateWithAuth = (
    path: string,
    requireAuth = false,
    signInPath = '/sign-in',
  ) => {
    const auth = readAuth();
    // Only bounce to sign-in once auth has settled as signed out; loading and
    // backend-rejected sessions proceed so the target guard can wait or report.
    if (
      requireAuth &&
      !auth.isLoading &&
      !auth.isBackendRejected &&
      !auth.isAuthenticated
    ) {
      const separator = signInPath.includes('?') ? '&' : '?';
      router.navigate(
        `${signInPath}${separator}redirectTo=${encodeURIComponent(path)}`,
      );
      return;
    }
    router.navigate(path);
  };

  const redirectAfterAuth = (fallbackPath = '/dashboard') => {
    const urlParams = new URLSearchParams(extractSearchString(router));
    router.navigate(
      toSafeRedirectPath(urlParams.get('redirectTo'), fallbackPath),
    );
  };

  return {
    navigateWithAuth,
    redirectAfterAuth,
    isAuthenticated: () => readAuth().isAuthenticated,
  };
}
