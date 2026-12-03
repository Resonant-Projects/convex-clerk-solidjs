import { describe, expect, test } from 'bun:test';
import type {
  AccessChecker,
  AuthGuardConfig,
  FeatureChecker,
  GuardRouterAdapter,
  PermissionChecker,
  RoleChecker,
} from '../src/guards/types.js';

describe('guards/core module isolation and type contracts', () => {
  test('router-free core modules have zero @solidjs/router or Clerk imports', async () => {
    const coreFiles = [
      './src/guards/core.ts',
      './src/guards/createAuthGuard.ts',
      './src/guards/createAuthNavigation.ts',
      './src/guards/redirect.ts',
      './src/guards/types.ts',
    ];
    for (const file of coreFiles) {
      const src = await Bun.file(file).text();
      expect(src).not.toContain('@solidjs/router');
      expect(src).not.toContain('@resonant-projects/clerk-solidjs');
      expect(src).not.toContain('@workos-inc/authkit-js');
    }
  });

  test('unified AccessChecker type works for role, permission, and feature checks', () => {
    const checker: AccessChecker = items => ({
      isLoading: false,
      hasAccess: items.includes('pro'),
      reason: items.includes('pro') ? undefined : 'Upgrade required',
    });

    const roleChecker: RoleChecker = checker;
    const permissionChecker: PermissionChecker = checker;
    const featureChecker: FeatureChecker = checker;

    expect(roleChecker(['pro'])).toEqual({
      isLoading: false,
      hasAccess: true,
      reason: undefined,
    });
    expect(permissionChecker(['admin'])).toEqual({
      isLoading: false,
      hasAccess: false,
      reason: 'Upgrade required',
    });
    expect(featureChecker(['pro']).hasAccess).toBe(true);
  });

  test('AuthGuardConfig accepts backend rejection handler and custom useAuthState', () => {
    const router: GuardRouterAdapter = {
      navigate: () => {},
      getCurrentPath: () => '/settings',
    };
    expect(router.getCurrentPath()).toBe('/settings');

    const config: AuthGuardConfig = {
      requireAuth: true,
      useAuthState: () => ({
        isLoading: false,
        isAuthenticated: true,
        isBackendRejected: false,
      }),
      requireRoles: ['admin'],
      roleChecker: () => ({ isLoading: false, hasAccess: true }),
      requirePermissions: ['billing:write'],
      permissionChecker: () => ({ isLoading: false, hasAccess: true }),
      requireFeatures: ['pro'],
      featureChecker: () => ({ isLoading: false, hasAccess: true }),
      onBackendRejected: () => {},
    };

    expect(config.requireRoles).toEqual(['admin']);
    expect(config.requirePermissions).toEqual(['billing:write']);
  });
});
