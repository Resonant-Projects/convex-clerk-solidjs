import type { Accessor } from 'solid-js';
import type { JSX } from '@solidjs/web';

/**
 * Result returned by an Access Checker (roles, permissions, or features).
 */
export interface AccessCheckResult {
  isLoading: boolean;
  hasAccess: boolean;
  reason?: string;
}

/**
 * Alias of `AccessCheckResult` for feature checks.
 */
export type FeatureCheckResult = AccessCheckResult;

/**
 * Reactive Access Checker evaluated by a Route Guard.
 */
export type AccessChecker = (required: string[]) => AccessCheckResult;

/** Role checker callback for `requireRoles`. */
export type RoleChecker = AccessChecker;

/** Permission checker callback for `requirePermissions`. */
export type PermissionChecker = AccessChecker;

/** Feature checker callback for `requireFeatures` (Stripe, LaunchDarkly, PostHog, etc.). */
export type FeatureChecker = AccessChecker;

/**
 * Minimal authentication state read by Route Guards and `useAuthNavigation`.
 * Satisfied by `useConvexAuth()` (Backend Auth State) or a custom Identity Provider hook.
 */
export interface GuardAuthState {
  readonly isLoading: boolean;
  readonly isAuthenticated: boolean;
  readonly isBackendRejected?: boolean;
}

/**
 * Router abstraction decoupling Route Guards from any specific router package.
 */
export interface GuardRouterAdapter {
  navigate: (path: string) => void;
  getCurrentPath: () => string;
  getSearch?: () => string;
}

/**
 * Configuration for `createAuthGuard` and `useAuthGuard`.
 */
export interface AuthGuardConfig {
  /** Whether authentication is required (default: true). */
  requireAuth?: boolean;
  /**
   * Auth state reader hook (default: `useConvexAuth`, which gates on Backend
   * Auth State). Override to gate directly on an Identity Provider hook.
   */
  useAuthState?: () => GuardAuthState;
  /** Role keys evaluated via `roleChecker` (required if non-empty). */
  requireRoles?: string[];
  /** Custom role checker (required if `requireRoles` is non-empty). */
  roleChecker?: RoleChecker;
  /** Permission keys evaluated via `permissionChecker` (required if non-empty). */
  requirePermissions?: string[];
  /** Custom permission checker (required if `requirePermissions` is non-empty). */
  permissionChecker?: PermissionChecker;
  /** Feature keys evaluated via `featureChecker` (required if non-empty). */
  requireFeatures?: string[];
  /** Custom feature checker (required if `requireFeatures` is non-empty). */
  featureChecker?: FeatureChecker;
  /** Path to redirect to when unauthorized (default: `'/sign-in'`). */
  redirectTo?: string;
  /** Optional fallback component factory for consumers rendering loading state. */
  fallback?: () => JSX.Element;
  /** Callback invoked when authorization fails (`status === 'unauthorized'`). */
  onUnauthorized?: (reason: string) => void;
  /**
   * Callback invoked when the Identity Provider reports signed-in yet Convex
   * rejected the token (`status === 'backend_rejected'`), instead of looping to sign-in.
   */
  onBackendRejected?: (reason: string) => void;
}

/**
 * The Route Guard's authorization status at any point in time.
 */
export type AuthorizationStatus =
  | { status: 'loading'; reason: string }
  | { status: 'authorized'; reason: string }
  | { status: 'unauthorized'; reason: string }
  | { status: 'backend_rejected'; reason: string };

/**
 * Return value from `createAuthGuard`, `useAuthGuard`, and convenience hooks.
 */
export interface AuthGuardResult {
  isLoading: Accessor<boolean>;
  isAuthorized: Accessor<boolean>;
  isUnauthorized: Accessor<boolean>;
  isBackendRejected: Accessor<boolean>;
  authorizationStatus: Accessor<AuthorizationStatus>;
}
