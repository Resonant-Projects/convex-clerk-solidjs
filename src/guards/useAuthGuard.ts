import { useLocation, useNavigate } from '@solidjs/router';
import { createAuthGuard } from './createAuthGuard.js';
import type {
  AuthGuardConfig,
  AuthGuardResult,
  FeatureChecker,
  GuardRouterAdapter,
  PermissionChecker,
  RoleChecker,
} from './types.js';

function useSolidRouterAdapter(): GuardRouterAdapter {
  const navigate = useNavigate();
  const location = useLocation();

  return {
    navigate: path => navigate(path),
    getCurrentPath: () => `${location.pathname}${location.search}`,
    getSearch: () => location.search,
  };
}

/**
 * Configurable Route Guard hook wired to `@solidjs/router`.
 * Checks authentication (defaulting to Backend Auth State), roles, permissions,
 * and features — redirecting unauthorized visitors when configured.
 *
 * @param config - Route guard configuration
 * @returns Reactive `AuthGuardResult` accessors
 */
export function useAuthGuard(config: AuthGuardConfig = {}): AuthGuardResult {
  const router = useSolidRouterAdapter();
  return createAuthGuard(router, config);
}

/**
 * Require authentication before rendering a route.
 *
 * @param redirectTo - Redirect path when unauthenticated (default: `'/sign-in'`)
 * @param config - Additional guard configuration overrides
 * @returns Reactive `AuthGuardResult` accessors
 */
export function useRequireAuth(
  redirectTo = '/sign-in',
  config: Omit<AuthGuardConfig, 'requireAuth' | 'redirectTo'> = {},
): AuthGuardResult {
  return useAuthGuard({ ...config, requireAuth: true, redirectTo });
}

/**
 * Require a role validated by `roleChecker`.
 *
 * @param role - Role key required for access
 * @param roleChecker - Role checker callback (for example from `createClerkGuardCheckers`)
 * @param redirectTo - Redirect path when unauthorized (default: `'/unauthorized'`)
 * @returns Reactive `AuthGuardResult` accessors
 */
export function useRequireRole(
  role: string,
  roleChecker: RoleChecker,
  redirectTo = '/unauthorized',
): AuthGuardResult {
  return useAuthGuard({ requireRoles: [role], roleChecker, redirectTo });
}

/**
 * Require a permission validated by `permissionChecker`.
 *
 * @param permission - Permission key required for access
 * @param permissionChecker - Permission checker callback
 * @param redirectTo - Redirect path when unauthorized (default: `'/unauthorized'`)
 * @returns Reactive `AuthGuardResult` accessors
 */
export function useRequirePermission(
  permission: string,
  permissionChecker: PermissionChecker,
  redirectTo = '/unauthorized',
): AuthGuardResult {
  return useAuthGuard({
    requirePermissions: [permission],
    permissionChecker,
    redirectTo,
  });
}

/**
 * Require a feature validated by `featureChecker`.
 *
 * @param feature - Feature key required for access
 * @param featureChecker - Custom feature checker callback
 * @param redirectTo - Redirect path when unauthorized (default: `'/unauthorized'`)
 * @returns Reactive `AuthGuardResult` accessors
 */
export function useRequireFeature(
  feature: string,
  featureChecker: FeatureChecker,
  redirectTo = '/unauthorized',
): AuthGuardResult {
  return useAuthGuard({
    requireFeatures: [feature],
    featureChecker,
    redirectTo,
  });
}
