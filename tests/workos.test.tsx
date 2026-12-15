import { flush as flushSignals } from 'solid-js';
import { mount } from './harness/mount.js';
import { describe, expect, test } from 'bun:test';
import {
  LoginRequiredError,
  RefreshError,
  type User,
} from '@workos-inc/authkit-js';
import { createRoot, createSignal } from 'solid-js';
import { useConvexAuth } from '../src/index.js';
import type { ConvexAuthState } from '../src/types.js';
import {
  ConvexProviderWithAuthKit,
  type WorkOSAuth,
  type WorkOSClient,
  type WorkOSCreateClientOptions,
  createWorkOSAuthKitAdapter,
} from '../src/workos/index.js';
import { createMockConvexClient } from './helpers.js';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

const sampleUser: User = {
  object: 'user',
  id: 'user_workos_1',
  email: 'ada@example.com',
  emailVerified: true,
  profilePictureUrl: null,
  firstName: 'Ada',
  lastName: 'Lovelace',
  lastSignInAt: null,
  externalId: undefined,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

function createFakeAuthKitFactory(initialUser: User | null = sampleUser) {
  let currentUser: User | null = initialUser;
  let capturedOpts: WorkOSCreateClientOptions | undefined;
  let tokenValue = 'jwt-initial';
  let nextTokenError: Error | null = null;
  let disposed = false;
  const getTokenCalls: Array<{ forceRefresh?: boolean } | undefined> = [];

  const fakeClient: Partial<WorkOSClient> = {
    getUser: () => currentUser,
    getAccessToken: async opts => {
      getTokenCalls.push(opts);
      if (nextTokenError) {
        const err = nextTokenError;
        nextTokenError = null;
        throw err;
      }
      return tokenValue;
    },
    dispose: () => {
      disposed = true;
    },
  };

  return {
    createClientFn: async (
      _clientId: string,
      opts?: WorkOSCreateClientOptions,
    ) => {
      capturedOpts = opts;
      return fakeClient as WorkOSClient;
    },
    getCapturedOptions: () => capturedOpts,
    setUser: (u: User | null) => {
      currentUser = u;
    },
    setToken: (t: string) => {
      tokenValue = t;
    },
    setNextError: (err: Error | null) => {
      nextTokenError = err;
    },
    isDisposed: () => disposed,
    getTokenCalls,
  };
}

describe('ConvexProviderWithAuthKit', () => {
  test('throws loudly if useAuth is not a function', () => {
    const { client } = createMockConvexClient();
    expect(() =>
      createRoot(dispose => {
        const props: any = { client, useAuth: undefined };
        mount(() => (
          <ConvexProviderWithAuthKit {...props}>
            {null}
          </ConvexProviderWithAuthKit>
        ));
        dispose();
      }),
    ).toThrow(/ConvexProviderWithAuthKit: `useAuth` must be a hook function/);
  });

  test('keeps Session Key stable across ordinary token rotation and re-auths on organizationId switch', async () => {
    const { client, calls } = createMockConvexClient();
    const [user, setUser] = createSignal<User | null>(sampleUser);
    const [orgId, setOrgId] = createSignal<string | undefined>('org_a');
    const [role, setRole] = createSignal<string | undefined>('member');
    let currentJwt = 'jwt-1';
    const tokenCalls: Array<{ forceRefresh?: boolean } | undefined> = [];

    const auth: WorkOSAuth = {
      isLoading: () => false,
      user,
      organizationId: orgId,
      role,
      getAccessToken: async opts => {
        tokenCalls.push(opts);
        return currentJwt;
      },
    };

    let convexAuth!: ConvexAuthState;
    const Probe = () => {
      convexAuth = useConvexAuth();
      return null;
    };

    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProviderWithAuthKit client={client} useAuth={() => auth}>
          <Probe />
        </ConvexProviderWithAuthKit>
      ));
      return dispose;
    });

    expect(calls.setAuth).toHaveLength(1);
    calls.setAuth[0]!.onChange(true);
    flushSignals();
    expect(convexAuth.isAuthenticated).toBe(true);

    // Token rotation without org/user/role change does NOT re-call setAuth.
    currentJwt = 'jwt-2';
    expect(
      await calls.setAuth[0]!.fetchToken({ forceRefreshToken: true }),
    ).toBe('jwt-2');
    expect(tokenCalls.at(-1)).toEqual({ forceRefresh: true });
    expect(calls.setAuth).toHaveLength(1);

    // Switching organization re-triggers setAuth and forces refresh on first fetch.
    setOrgId('org_b');
    await flush();
    expect(calls.setAuth).toHaveLength(2);
    expect(convexAuth.isLoading).toBe(true);
    await calls.setAuth[1]!.fetchToken({ forceRefreshToken: false });
    expect(tokenCalls.at(-1)).toEqual({ forceRefresh: true });

    // Switching role triggers re-auth as well.
    setRole('admin');
    await flush();
    expect(calls.setAuth).toHaveLength(3);

    // Sign out
    setUser(null);
    await flush();
    expect(calls.setAuth).toHaveLength(4);
    expect(
      await calls.setAuth[3]!.fetchToken({ forceRefreshToken: false }),
    ).toBeNull();

    dispose();
  });
});

describe('createWorkOSAuthKitAdapter', () => {
  test('hydrates session, chains callbacks, derives claims, and keeps Session Key stable on token refresh', async () => {
    const prevWindow = globalThis.window;
    globalThis.window = {} as Window & typeof globalThis;

    try {
      const factory = createFakeAuthKitFactory(sampleUser);
      const userRefreshes: string[] = [];
      const userRedirects: string[] = [];
      const userFailures: number[] = [];

      const claimsByToken: Record<string, { org_id?: string; role?: string }> =
        {
          'jwt-initial': { org_id: 'org_1', role: 'member' },
          'jwt-rotated': { org_id: 'org_1', role: 'member' },
          'jwt-org-2': { org_id: 'org_2', role: 'admin' },
        };

      const adapter = createWorkOSAuthKitAdapter({
        clientId: 'client_123',
        createClientFn: factory.createClientFn,
        getClaimsFn: ((token: string) => ({
          sid: 's1',
          iss: 'iss',
          sub: sampleUser.id,
          exp: 9999999999,
          iat: 1,
          jti: 'j1',
          ...claimsByToken[token],
        })) as any,
        clientOptions: {
          onRefresh: res => userRefreshes.push(res.accessToken),
          onRedirectCallback: params => {
            expect(adapter.user()?.id).toBe(sampleUser.id);
            expect(adapter.organizationId()).toBe('org_2');
            expect(adapter.role()).toBe('admin');
            userRedirects.push(params.accessToken);
          },
          onRefreshFailure: () => {
            expect(adapter.user()).toBeNull();
            expect(adapter.organizationId()).toBeUndefined();
            expect(adapter.role()).toBeUndefined();
            userFailures.push(1);
          },
        },
      });

      const { client, calls } = createMockConvexClient();
      let convexAuth!: ConvexAuthState;
      const Probe = () => {
        convexAuth = useConvexAuth();
        return null;
      };

      const disposeRoot = createRoot(dispose => {
        mount(() => (
          <ConvexProviderWithAuthKit client={client} useAuth={adapter.useAuth}>
            <Probe />
          </ConvexProviderWithAuthKit>
        ));
        return dispose;
      });

      await adapter.ready;
      await flush();

      expect(adapter.isLoading()).toBe(false);
      expect(adapter.user()?.id).toBe(sampleUser.id);
      expect(adapter.organizationId()).toBe('org_1');
      expect(adapter.role()).toBe('member');
      expect(calls.setAuth).toHaveLength(1);
      calls.setAuth[0]!.onChange(true);
      flushSignals();
      expect(convexAuth.isAuthenticated).toBe(true);

      // Chained onRefresh with same org/role rotates token WITHOUT resetting setAuth!
      factory.getCapturedOptions()?.onRefresh?.({
        user: sampleUser,
        accessToken: 'jwt-rotated',
        authenticationMethod: 'Password',
        organizationId: 'org_1',
      });
      await flush();
      expect(userRefreshes).toEqual(['jwt-rotated']);
      expect(calls.setAuth).toHaveLength(1);

      // Chained onRedirectCallback to a new org switches Session Key.
      factory.getCapturedOptions()?.onRedirectCallback?.({
        user: sampleUser,
        accessToken: 'jwt-org-2',
        refreshToken: 'rt_2',
        authenticationMethod: 'GoogleOAuth',
        organizationId: 'org_2',
        state: null,
      });
      await flush();
      expect(userRedirects).toEqual(['jwt-org-2']);
      expect(adapter.organizationId()).toBe('org_2');
      expect(adapter.role()).toBe('admin');
      expect(calls.setAuth).toHaveLength(2);

      // Chained onRefreshFailure clears user & signs out Convex cleanly.
      factory.getCapturedOptions()?.onRefreshFailure?.({
        signIn: async () => {},
      });
      await flush();
      expect(userFailures).toEqual([1]);
      expect(adapter.user()).toBeNull();
      expect(calls.setAuth).toHaveLength(3);

      adapter.dispose();
      expect(factory.isDisposed()).toBe(true);
      disposeRoot();
    } finally {
      globalThis.window = prevWindow;
    }
  });

  test('maps LoginRequiredError/terminal RefreshError to null and preserves user while surfacing transient RefreshError to onAuthError', async () => {
    const prevWindow = globalThis.window;
    globalThis.window = {} as Window & typeof globalThis;

    try {
      const factory = createFakeAuthKitFactory(sampleUser);
      const observedErrors: unknown[] = [];

      const adapter = createWorkOSAuthKitAdapter({
        clientId: 'client_123',
        createClientFn: factory.createClientFn,
        getClaimsFn: (() => ({ org_id: 'org_1', role: 'member' })) as any,
      });

      const { client, calls } = createMockConvexClient();
      const disposeRoot = createRoot(dispose => {
        mount(() => (
          <ConvexProviderWithAuthKit
            client={client}
            useAuth={adapter.useAuth}
            onAuthError={e => observedErrors.push(e)}
          >
            {null}
          </ConvexProviderWithAuthKit>
        ));
        return dispose;
      });

      await adapter.ready;
      await flush();

      // 1. Transient RefreshError keeps user signal intact, triggers onAuthError, returns null to Convex.
      const transientErr = new RefreshError('network blip', {
        isTransient: true,
        status: 503,
      });
      factory.setNextError(transientErr);
      expect(
        await calls.setAuth[0]!.fetchToken({ forceRefreshToken: false }),
      ).toBeNull();
      expect(adapter.user()?.id).toBe(sampleUser.id);
      expect(observedErrors).toEqual([transientErr]);

      // 2. LoginRequiredError clears session and returns null without triggering transient error observer.
      factory.setNextError(new LoginRequiredError('session expired'));
      expect(
        await calls.setAuth[0]!.fetchToken({ forceRefreshToken: false }),
      ).toBeNull();
      await flush();
      expect(adapter.user()).toBeNull();
      expect(observedErrors).toHaveLength(1);

      // 3. Re-hydrate via syncSession, then terminal RefreshError clears session cleanly.
      factory.setUser(sampleUser);
      await adapter.syncSession();
      await flush();
      expect(adapter.user()?.id).toBe(sampleUser.id);

      factory.setNextError(
        new RefreshError('invalid grant', { isTransient: false, status: 400 }),
      );
      expect(
        await calls.setAuth.at(-1)!.fetchToken({ forceRefreshToken: false }),
      ).toBeNull();
      await flush();
      expect(adapter.user()).toBeNull();
      expect(observedErrors).toHaveLength(1);

      adapter.dispose();
      disposeRoot();
    } finally {
      globalThis.window = prevWindow;
    }
  });

  test('disposes client created asynchronously if dispose() is called before ready resolves', async () => {
    const prevWindow = globalThis.window;
    globalThis.window = {} as Window & typeof globalThis;

    try {
      let resolveClient!: (c: WorkOSClient) => void;
      let innerDisposed = false;

      const adapter = createWorkOSAuthKitAdapter({
        clientId: 'client_123',
        createClientFn: () =>
          new Promise(resolve => {
            resolveClient = resolve;
          }),
        getClaimsFn: (() => ({})) as any,
      });

      adapter.dispose();
      resolveClient({
        getUser: () => sampleUser,
        getAccessToken: async () => 'jwt',
        dispose: () => {
          innerDisposed = true;
        },
      } as unknown as WorkOSClient);

      await adapter.ready;
      expect(innerDisposed).toBe(true);
      expect(adapter.client()).toBeNull();
      expect(adapter.user()).toBeNull();
    } finally {
      globalThis.window = prevWindow;
    }
  });

  test('is SSR-safe when window is undefined', async () => {
    const prevWindow = globalThis.window;
    // @ts-expect-error simulating SSR global without window
    globalThis.window = undefined;

    try {
      const adapter = createWorkOSAuthKitAdapter({
        clientId: 'client_ssr',
      });

      await adapter.ready;
      expect(adapter.isLoading()).toBe(false);
      expect(adapter.user()).toBeNull();
      expect(adapter.client()).toBeNull();
      expect(await adapter.useAuth().getAccessToken()).toBeNull();
      adapter.dispose();
    } finally {
      globalThis.window = prevWindow;
    }
  });
});
