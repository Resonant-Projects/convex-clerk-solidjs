import { useLocation, useNavigate } from '@solidjs/router';
import { useConvexAuth } from '../index.js';
import {
  type AuthNavigationResult,
  createAuthNavigation,
} from './createAuthNavigation.js';
import type { GuardAuthState } from './types.js';

export { createAuthNavigation, type AuthNavigationResult };

/**
 * Auth-aware navigation helpers bound to `@solidjs/router` and defaulting to
 * Backend Auth State via `useConvexAuth()`.
 *
 * @param useAuthState - Optional auth state reader hook override
 * @returns `navigateWithAuth`, `redirectAfterAuth`, and `isAuthenticated` accessor
 */
export function useAuthNavigation(
  useAuthState: () => GuardAuthState = useConvexAuth,
): AuthNavigationResult {
  const navigate = useNavigate();
  const location = useLocation();

  return createAuthNavigation(
    {
      navigate: path => navigate(path),
      getCurrentPath: () => `${location.pathname}${location.search}`,
      getSearch: () => location.search,
    },
    useAuthState,
  );
}
