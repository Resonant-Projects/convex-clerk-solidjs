import { flush as flushSignals } from 'solid-js';
import { mount } from './harness/mount.js';
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { createRoot, createSignal } from 'solid-js';
import { createClerkGuardCheckers } from '../src/clerk/index.js';
import { createAuthGuard, createAuthNavigation } from '../src/guards/core.js';
import type { AuthGuardConfig, GuardAuthState } from '../src/guards/types.js';
import { ConvexProviderWithAuth } from '../src/index.js';
import {
  createMockAuthBridge,
  createMockConvexClient,
  createMockRouterAdapter,
} from './helpers.js';

// Avoid importing anything before mocking @solidjs/router for the thin router tests below.
let routerPathname = '/admin';
let routerSearch = '?tab=1';
const routerNavigations: string[] = [];

mock.module('@solidjs/router', () => ({
  useNavigate: () => (path: string) => routerNavigations.push(path),
  useLocation: () => ({
    get pathname() {
      return routerPathname;
    },
    get search() {
      return routerSearch;
    },
  }),
}));

const {
  useAuthGuard,
  useRequireAuth,
  useRequireRole,
  useRequirePermission,
  useRequireFeature,
  useAuthNavigation,
} = await import('../src/guards/index.js');

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => {
  routerPathname = '/admin';
  routerSearch = '?tab=1';
  routerNavigations.length = 0;
});

describe('router-agnostic createAuthGuard + Backend Auth State', () => {
  test('defaults requireAuth to useConvexAuth() and waits for Convex backend confirmation', async () => {
    const { client, calls } = createMockConvexClient();
    const bridge = createMockAuthBridge({ isAuthenticated: true });
    const router = createMockRouterAdapter('/billing', '?plan=pro');
    const unauthorized: string[] = [];

    let result!: ReturnType<typeof createAuthGuard>;
    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProviderWithAuth client={client} useAuth={bridge.useAuth}>
          {(() => {
            result = createAuthGuard(router.adapter, {
              onUnauthorized: r => unauthorized.push(r),
            });
            return null;
          })()}
        </ConvexProviderWithAuth>
      ));
      return dispose;
    });

    // Identity Provider is signed in, but Convex hasn't confirmed yet -> stays loading!
    expect(result.isLoading()).toBe(true);
    expect(result.isAuthorized()).toBe(false);
    expect(router.navigations).toEqual([]);

    calls.setAuth[0]!.onChange(true);
    await flush();
    expect(result.isAuthorized()).toBe(true);
    expect(result.isLoading()).toBe(false);

    // Sign out revokes access and redirects with encoded return path.
    bridge.setIsAuthenticated(false);
    await flush();
    expect(result.isUnauthorized()).toBe(true);
    expect(unauthorized).toEqual(['Authentication required']);
    expect(router.navigations).toEqual([
      `/sign-in?redirectTo=${encodeURIComponent('/billing?plan=pro')}`,
    ]);
    dispose();
  });

  test('prevents redirect loop on backend_rejected and notifies onBackendRejected without navigating', async () => {
    const { client, calls } = createMockConvexClient();
    const bridge = createMockAuthBridge({ isAuthenticated: true });
    const router = createMockRouterAdapter('/dashboard', '');
    const rejectedReasons: string[] = [];
    const unauthorizedReasons: string[] = [];

    let result!: ReturnType<typeof createAuthGuard>;
    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProviderWithAuth client={client} useAuth={bridge.useAuth}>
          {(() => {
            result = createAuthGuard(router.adapter, {
              onBackendRejected: r => rejectedReasons.push(r),
              onUnauthorized: r => unauthorizedReasons.push(r),
            });
            return null;
          })()}
        </ConvexProviderWithAuth>
      ));
      return dispose;
    });

    // Convex rejects token while Identity Provider is signed in.
    calls.setAuth[0]!.onChange(false);
    await flush();

    expect(result.isBackendRejected()).toBe(true);
    expect(result.isAuthorized()).toBe(false);
    expect(result.isUnauthorized()).toBe(false);
    expect(rejectedReasons).toEqual(['Backend rejected authentication token']);
    expect(unauthorizedReasons).toEqual([]);
    expect(router.navigations).toEqual([]);
    dispose();
  });

  test('supports custom useAuthState override for instant Identity Provider gating', () => {
    const [loading, setLoading] = createSignal(false);
    const [authed, setAuthed] = createSignal(true);
    const router = createMockRouterAdapter('/fast', '');

    const { result, dispose } = createRoot(dispose => ({
      result: createAuthGuard(router.adapter, {
        useAuthState: (): GuardAuthState => ({
          isLoading: loading(),
          isAuthenticated: authed(),
        }),
      }),
      dispose,
    }));

    flushSignals();
    expect(result.isAuthorized()).toBe(true);
    setLoading(true);
    flushSignals();
    expect(result.isLoading()).toBe(true);
    setLoading(false);
    setAuthed(false);
    flushSignals();
    expect(result.isUnauthorized()).toBe(true);
    expect(router.navigations).toEqual(['/sign-in?redirectTo=%2Ffast']);
    dispose();
  });

  test('evaluates role, permission, and feature checkers (including Clerk checkers) and fails closed when missing', async () => {
    const router = createMockRouterAdapter('/org', '');
    const [featureLoaded, setFeatureLoaded] = createSignal(false);
    const [hasPro, setHasPro] = createSignal(false);
    const clerkCheckers = createClerkGuardCheckers({
      isLoaded: true,
      isSignedIn: true,
      getToken: async () => 'jwt',
      has: params => 'role' in params && params.role === 'org:admin',
    });

    const { result, dispose } = createRoot(dispose => ({
      result: createAuthGuard(router.adapter, {
        useAuthState: () => ({ isLoading: false, isAuthenticated: true }),
        requireRoles: ['org:admin'],
        roleChecker: clerkCheckers.roleChecker,
        requireFeatures: ['pro'],
        featureChecker: () => ({
          isLoading: !featureLoaded(),
          hasAccess: hasPro(),
          reason: hasPro() ? undefined : 'Pro plan required',
        }),
        redirectTo: '/upgrade',
      }),
      dispose,
    }));

    expect(result.isLoading()).toBe(true);
    expect(router.navigations).toEqual([]);

    setFeatureLoaded(true);
    await flush();
    expect(result.isUnauthorized()).toBe(true);
    expect(result.authorizationStatus().reason).toBe('Pro plan required');
    expect(router.navigations).toEqual(['/upgrade']);

    setHasPro(true);
    await flush();
    expect(result.isAuthorized()).toBe(true);
    dispose();

    // Missing required roleChecker fails closed with console warning.
    const warnCalls: unknown[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => warnCalls.push(args);
    try {
      const router2 = createMockRouterAdapter('/missing', '');
      const { result: r2, dispose: d2 } = createRoot(dispose => ({
        result: createAuthGuard(router2.adapter, {
          useAuthState: () => ({ isLoading: false, isAuthenticated: true }),
          requireRoles: ['admin'],
        }),
        dispose,
      }));
      expect(r2.isUnauthorized()).toBe(true);
      expect(r2.authorizationStatus().reason).toBe(
        'No role checker configured',
      );
      expect(warnCalls.length).toBe(1);
      d2();
    } finally {
      console.warn = origWarn;
    }
  });

  test('deduplicates redirects when unrelated signals recompute to the same denial', async () => {
    const [tick, setTick] = createSignal(0);
    const router = createMockRouterAdapter('/secret', '');
    const callbacks: string[] = [];

    const { result, dispose } = createRoot(dispose => ({
      result: createAuthGuard(router.adapter, {
        useAuthState: () => {
          tick();
          return { isLoading: false, isAuthenticated: false };
        },
        onUnauthorized: r => callbacks.push(r),
      }),
      dispose,
    }));

    flushSignals();
    expect(result.isUnauthorized()).toBe(true);
    expect(router.navigations).toHaveLength(1);
    expect(callbacks).toHaveLength(1);

    setTick(1);
    await flush();
    setTick(2);
    await flush();
    expect(router.navigations).toHaveLength(1);
    expect(callbacks).toHaveLength(1);
    dispose();
  });

  test('router-agnostic createAuthNavigation is SSR-safe (no window read) and validates redirectTo', () => {
    const prevWindow = globalThis.window;
    // @ts-expect-error simulating SSR environment without window
    globalThis.window = undefined;
    try {
      const router = createMockRouterAdapter(
        '/sign-in',
        '?redirectTo=%2Fbilling%3Ftab%3D2',
      );
      const [authed, setAuthed] = createSignal(false);

      const { nav, dispose } = createRoot(dispose => ({
        nav: createAuthNavigation(router.adapter, () => ({
          isLoading: false,
          isAuthenticated: authed(),
        })),
        dispose,
      }));

      expect(nav.isAuthenticated()).toBe(false);
      nav.navigateWithAuth('/projects', true);
      expect(router.navigations).toEqual(['/sign-in?redirectTo=%2Fprojects']);

      nav.redirectAfterAuth('/dashboard');
      expect(router.navigations.at(-1)).toBe('/billing?tab=2');

      router.setLocation('/sign-in', '?redirectTo=https%3A%2F%2Fevil.example');
      flushSignals();
      nav.redirectAfterAuth('/safe');
      expect(router.navigations.at(-1)).toBe('/safe');

      setAuthed(true);
      flushSignals();
      expect(nav.isAuthenticated()).toBe(true);
      nav.navigateWithAuth('/projects', true);
      expect(router.navigations.at(-1)).toBe('/projects');

      // Loading and backend-rejected sessions must NOT bounce to /sign-in.
      const [loading, setLoading] = createSignal(true);
      const [rejected, setRejected] = createSignal(false);
      const { nav: navPending, dispose: disposePending } = createRoot(d => ({
        nav: createAuthNavigation(router.adapter, () => ({
          isLoading: loading(),
          isAuthenticated: false,
          isBackendRejected: rejected(),
        })),
        dispose: d,
      }));

      navPending.navigateWithAuth('/settings', true);
      expect(router.navigations.at(-1)).toBe('/settings');

      setLoading(false);
      flushSignals();
      setRejected(true);
      flushSignals();
      navPending.navigateWithAuth('/settings', true);
      expect(router.navigations.at(-1)).toBe('/settings');

      setRejected(false);
      flushSignals();
      navPending.navigateWithAuth('/settings', true);
      expect(router.navigations.at(-1)).toBe('/sign-in?redirectTo=%2Fsettings');

      // Inserts redirectTo before URL fragments and preserves existing search params.
      navPending.navigateWithAuth('/projects', true, '/sign-in#password');
      expect(router.navigations.at(-1)).toBe(
        '/sign-in?redirectTo=%2Fprojects#password',
      );
      navPending.navigateWithAuth(
        '/projects',
        true,
        '/sign-in?mode=magic#password',
      );
      expect(router.navigations.at(-1)).toBe(
        '/sign-in?mode=magic&redirectTo=%2Fprojects#password',
      );

      const noSearchAdapter = createMockRouterAdapter(
        '/sign-in?redirectTo=%2Fprojects#password',
        '',
      );
      const navNoGetSearch = createAuthNavigation(
        {
          navigate: noSearchAdapter.adapter.navigate,
          getCurrentPath: noSearchAdapter.adapter.getCurrentPath,
        },
        () => ({ isLoading: false, isAuthenticated: false }),
      );
      navNoGetSearch.redirectAfterAuth('/dashboard');
      expect(noSearchAdapter.navigations.at(-1)).toBe('/projects');

      disposePending();

      dispose();
    } finally {
      globalThis.window = prevWindow;
    }
  });

  test('persistent guard re-redirects across protected routes, preserves fragment, and skips self-redirect', async () => {
    const router = createMockRouterAdapter('/settings', '');
    const callbacks: string[] = [];

    const { result, dispose } = createRoot(dispose => ({
      result: createAuthGuard(router.adapter, {
        useAuthState: () => ({ isLoading: false, isAuthenticated: false }),
        redirectTo: '/sign-in#password',
        onUnauthorized: r => callbacks.push(r),
      }),
      dispose,
    }));

    flushSignals();
    expect(result.isUnauthorized()).toBe(true);
    expect(router.navigations).toEqual([
      '/sign-in?redirectTo=%2Fsettings#password',
    ]);
    expect(callbacks).toHaveLength(1);

    // Navigating while already on /sign-in should NOT re-trigger navigation or onUnauthorized.
    router.setLocation('/sign-in?redirectTo=%2Fsettings#password', '');
    await flush();
    expect(router.navigations).toEqual([
      '/sign-in?redirectTo=%2Fsettings#password',
    ]);
    expect(callbacks).toHaveLength(1);

    // Navigating back from /sign-in to the same protected route /settings redirects again.
    router.setLocation('/settings', '');
    await flush();
    expect(router.navigations).toEqual([
      '/sign-in?redirectTo=%2Fsettings#password',
      '/sign-in?redirectTo=%2Fsettings#password',
    ]);

    // Navigating to another protected route under the same persistent guard re-redirects.
    router.setLocation('/billing', '');
    await flush();
    expect(router.navigations).toEqual([
      '/sign-in?redirectTo=%2Fsettings#password',
      '/sign-in?redirectTo=%2Fsettings#password',
      '/sign-in?redirectTo=%2Fbilling#password',
    ]);
    expect(callbacks).toHaveLength(3);

    dispose();
  });

  test('normalizes trailing slash on redirect target and skips useConvexAuth when requireAuth is false', async () => {
    const trailingSlashRouter = createMockRouterAdapter('/settings', '');
    const disposeTrailing = createRoot(dispose => {
      createAuthGuard(trailingSlashRouter.adapter, {
        useAuthState: () => ({ isLoading: false, isAuthenticated: false }),
        redirectTo: '/sign-in/',
      });
      return dispose;
    });
    flushSignals();
    expect(trailingSlashRouter.navigations).toEqual([
      '/sign-in/?redirectTo=%2Fsettings',
    ]);
    trailingSlashRouter.setLocation('/sign-in', '?redirectTo=%2Fsettings');
    await flush();
    expect(trailingSlashRouter.navigations).toHaveLength(1);
    disposeTrailing();

    // Access-only guard outside <ConvexProvider> must not invoke useConvexAuth().
    const featureRouter = createMockRouterAdapter('/beta', '');
    const { result, dispose: disposeFeature } = createRoot(dispose => ({
      result: createAuthGuard(featureRouter.adapter, {
        requireAuth: false,
        requireFeatures: ['beta'],
        featureChecker: f => ({
          isLoading: false,
          hasAccess: f.includes('beta'),
        }),
      }),
      dispose,
    }));
    expect(result.isAuthorized()).toBe(true);
    disposeFeature();
  });
});

describe('@solidjs/router thin guard hooks', () => {
  const authedOverride: AuthGuardConfig['useAuthState'] = () => ({
    isLoading: false,
    isAuthenticated: true,
  });

  test('useAuthGuard, convenience hooks, and useAuthNavigation integrate with @solidjs/router', async () => {
    const { client, calls } = createMockConvexClient();
    const bridge = createMockAuthBridge({ isAuthenticated: true });

    let navResult!: ReturnType<typeof useAuthNavigation>;
    let roleResult!: ReturnType<typeof useRequireRole>;
    let permResult!: ReturnType<typeof useRequirePermission>;
    let featResult!: ReturnType<typeof useRequireFeature>;
    let authResult!: ReturnType<typeof useRequireAuth>;
    let directGuardResult!: ReturnType<typeof useAuthGuard>;

    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProviderWithAuth client={client} useAuth={bridge.useAuth}>
          {(() => {
            directGuardResult = useAuthGuard({ requireAuth: true });
            authResult = useRequireAuth('/login');
            roleResult = useRequireRole(
              'admin',
              roles => ({
                isLoading: false,
                hasAccess: roles.includes('admin'),
              }),
              '/denied',
            );
            permResult = useRequirePermission('read', () => ({
              isLoading: false,
              hasAccess: false,
              reason: 'No read',
            }));
            featResult = useRequireFeature('ai', () => ({
              isLoading: false,
              hasAccess: true,
            }));
            navResult = useAuthNavigation(authedOverride);
            return null;
          })()}
        </ConvexProviderWithAuth>
      ));
      return dispose;
    });

    calls.setAuth[0]!.onChange(true);
    await flush();

    expect(directGuardResult.isAuthorized()).toBe(true);
    expect(authResult.isAuthorized()).toBe(true);
    expect(roleResult.isAuthorized()).toBe(true);
    expect(permResult.isUnauthorized()).toBe(true);
    expect(featResult.isAuthorized()).toBe(true);
    expect(routerNavigations).toEqual(['/unauthorized']);

    routerSearch = '?redirectTo=%2Fworkspace';
    navResult.redirectAfterAuth();
    expect(routerNavigations.at(-1)).toBe('/workspace');

    dispose();
  });
});
