import type { Accessor } from 'solid-js';

/**
 * Minimal Clerk `has()` parameter shapes used for organization role and
 * permission checks.
 */
export type ClerkHasParams = { role: string } | { permission: string };

/**
 * Structural contract for Clerk's `useAuth()` return value.
 * Accepts both raw values and SolidJS accessors.
 */
export interface ClerkAuth {
  isLoaded: boolean | Accessor<boolean>;
  isSignedIn: boolean | undefined | Accessor<boolean | undefined>;
  getToken: (opts: {
    template?: string;
    skipCache?: boolean;
  }) => Promise<string | null>;
  userId?: string | null | Accessor<string | null | undefined>;
  orgId?: string | null | Accessor<string | null | undefined>;
  orgRole?: string | null | Accessor<string | null | undefined>;
  has?: (params: ClerkHasParams) => boolean;
}

/**
 * Clerk's `useAuth` hook function type.
 */
export type UseClerkAuth = () => ClerkAuth;

/**
 * Access check result compatible with `./guards` Access Checkers.
 */
export interface ClerkAccessCheckResult {
  isLoading: boolean;
  hasAccess: boolean;
  reason?: string;
}

/**
 * Role and permission Access Checkers backed by Clerk's `has()`.
 */
export interface ClerkGuardCheckers {
  roleChecker: (requiredRoles: string[]) => ClerkAccessCheckResult;
  permissionChecker: (requiredPermissions: string[]) => ClerkAccessCheckResult;
}
