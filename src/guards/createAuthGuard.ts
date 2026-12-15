import { createEffect, createMemo } from 'solid-js';
import { useConvexAuth } from '../index.js';
import { appendRedirectParam, extractPathname } from './redirect.js';
import type {
  AccessChecker,
  AuthGuardConfig,
  AuthGuardResult,
  AuthorizationStatus,
  GuardRouterAdapter,
} from './types.js';

function evaluateAccessChecker(
  required: string[],
  checker: AccessChecker | undefined,
  kind: 'role' | 'permission' | 'feature',
): AuthorizationStatus | null {
  if (required.length === 0) {
    return null;
  }

  if (!checker) {
    console.warn(
      `useAuthGuard: require${kind[0]?.toUpperCase()}${kind.slice(1)}s specified but no ${kind}Checker provided`,
    );
    return {
      status: 'unauthorized',
      reason: `No ${kind} checker configured`,
    };
  }

  const result = checker(required);
  if (result.isLoading) {
    return {
      status: 'loading',
      reason: `Loading ${kind} access`,
    };
  }

  if (!result.hasAccess) {
    return {
      status: 'unauthorized',
      reason:
        result.reason ?? `Missing required ${kind}(s): ${required.join(', ')}`,
    };
  }

  return null;
}

/**
 * Router-agnostic Route Guard factory. Evaluates authentication (defaulting to
 * Backend Auth State via `useConvexAuth()`), then optional role, permission, and
 * feature Access Checkers, performing deduplicated redirects on denial while
 * avoiding redirect loops when `isBackendRejected` is true.
 *
 * @param router - Navigation and current-path adapter
 * @param config - Route guard configuration
 * @returns Reactive `AuthGuardResult` accessors
 */
export function createAuthGuard(
  router: GuardRouterAdapter,
  config: AuthGuardConfig = {},
): AuthGuardResult {
  const {
    requireAuth = true,
    useAuthState = useConvexAuth,
    requireRoles = [],
    requirePermissions = [],
    requireFeatures = [],
    roleChecker,
    permissionChecker,
    featureChecker,
    redirectTo = '/sign-in',
    onUnauthorized,
    onBackendRejected,
  } = config;

  // Read auth inside a memo only when auth is required so feature-only guards
  // (`requireAuth: false`) can run outside <ConvexProvider>.
  const readAuth = requireAuth ? createMemo(() => useAuthState()) : null;

  const authorizationStatus = createMemo<AuthorizationStatus>(
    () => {
      if (requireAuth && readAuth) {
        const auth = readAuth();
        if (auth.isLoading) {
          return { status: 'loading', reason: 'Auth not loaded' };
        }
        if (auth.isBackendRejected) {
          return {
            status: 'backend_rejected',
            reason: 'Backend rejected authentication token',
          };
        }
        if (!auth.isAuthenticated) {
          return {
            status: 'unauthorized',
            reason: 'Authentication required',
          };
        }
      }

      const checks: Array<{
        required: string[];
        checker: AccessChecker | undefined;
        kind: 'role' | 'permission' | 'feature';
      }> = [
        { required: requireRoles, checker: roleChecker, kind: 'role' },
        {
          required: requirePermissions,
          checker: permissionChecker,
          kind: 'permission',
        },
        { required: requireFeatures, checker: featureChecker, kind: 'feature' },
      ];

      for (const check of checks) {
        const failure = evaluateAccessChecker(
          check.required,
          check.checker,
          check.kind,
        );
        if (failure) {
          return failure;
        }
      }

      return { status: 'authorized', reason: 'All checks passed' };
    },
    {
      equals: (prev, next) =>
        prev.status === next.status && prev.reason === next.reason,
    },
  );

  let lastDispatchedKey: string | null = null;

  createEffect(
    () => {
      const status = authorizationStatus();
      return {
        status,
        currentPath:
          status.status === 'unauthorized' ? router.getCurrentPath() : null,
      };
    },
    ({ status, currentPath }) => {
      const key = `${status.status}:${status.reason}`;

      if (status.status === 'backend_rejected') {
        if (key !== lastDispatchedKey) {
          lastDispatchedKey = key;
          onBackendRejected?.(status.reason);
        }
        return;
      }

      if (currentPath !== null) {
        const currentPathname = extractPathname(currentPath);
        const redirectPathname = redirectTo
          ? extractPathname(redirectTo)
          : null;
        // Already on the redirect destination (e.g. /sign-in): skip redirecting and
        // clear lastDispatchedKey so navigating back to a protected route redirects again.
        if (redirectPathname && currentPathname === redirectPathname) {
          lastDispatchedKey = null;
          return;
        }

        const pathKey = `${key}:${currentPath}`;
        if (pathKey !== lastDispatchedKey) {
          lastDispatchedKey = pathKey;
          onUnauthorized?.(status.reason);
          if (redirectTo && redirectPathname) {
            if (
              redirectPathname === '/sign-in' ||
              redirectPathname.startsWith('/sign-in')
            ) {
              router.navigate(appendRedirectParam(redirectTo, currentPath));
            } else {
              router.navigate(redirectTo);
            }
          }
        }
        return;
      }

      lastDispatchedKey = null;
    },
  );

  return {
    isLoading: () => authorizationStatus().status === 'loading',
    isAuthorized: () => authorizationStatus().status === 'authorized',
    isUnauthorized: () => authorizationStatus().status === 'unauthorized',
    isBackendRejected: () =>
      authorizationStatus().status === 'backend_rejected',
    authorizationStatus,
  };
}
