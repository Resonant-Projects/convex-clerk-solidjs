import { safeAuthAccess } from '../index.js';
import type {
  ClerkAccessCheckResult,
  ClerkAuth,
  ClerkGuardCheckers,
} from './types.js';

function checkClerkGrants(
  authInput: ClerkAuth | (() => ClerkAuth),
  required: string[],
  kind: 'role' | 'permission',
): ClerkAccessCheckResult {
  const auth = safeAuthAccess(authInput);
  if (!safeAuthAccess(auth.isLoaded)) {
    return { isLoading: true, hasAccess: false, reason: 'Auth not loaded' };
  }

  if (required.length === 0) {
    return { isLoading: false, hasAccess: true };
  }

  const has = auth.has;
  if (typeof has !== 'function') {
    return {
      isLoading: false,
      hasAccess: false,
      reason: `Clerk auth.has() unavailable for ${kind} check`,
    };
  }

  const hasAccess = required.some(item =>
    kind === 'role' ? has({ role: item }) : has({ permission: item }),
  );

  return hasAccess
    ? { isLoading: false, hasAccess: true }
    : {
        isLoading: false,
        hasAccess: false,
        reason: `Missing required ${kind}(s)`,
      };
}

/**
 * Create `roleChecker` and `permissionChecker` Access Checkers backed by Clerk's
 * `has()` method (preserving any-of semantics across the requested items).
 *
 * @param auth - Clerk auth object or accessor returning one (from `useAuth()`)
 * @returns `{ roleChecker, permissionChecker }` compatible with `./guards`
 */
export function createClerkGuardCheckers(
  auth: ClerkAuth | (() => ClerkAuth),
): ClerkGuardCheckers {
  return {
    roleChecker: requiredRoles => checkClerkGrants(auth, requiredRoles, 'role'),
    permissionChecker: requiredPermissions =>
      checkClerkGrants(auth, requiredPermissions, 'permission'),
  };
}
