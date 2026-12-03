import { describe, expect, test } from 'bun:test';
import type { FunctionReference } from 'convex/server';
import { ErrorBoundary, createRoot, createSignal } from 'solid-js';
import { Authenticated } from '../src/components.js';
import {
  ConvexProvider,
  ConvexProviderWithAuth,
  useConvexAuth,
  useConvexClient,
} from '../src/provider.js';
import { createQuery } from '../src/query.js';
import type { ConvexAuthState } from '../src/types.js';
import { createMockAuthBridge, createMockConvexClient } from './helpers.js';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function mountWithAuth(
  client: unknown,
  useAuth: unknown,
  onAuthError?: (error: unknown) => void,
) {
  let auth!: ConvexAuthState;
  let resolvedClient: unknown;
  const Probe = () => {
    auth = useConvexAuth();
    resolvedClient = useConvexClient();
    return null;
  };
  const dispose = createRoot(dispose => {
    const props: any = { client, useAuth, onAuthError };
    <ConvexProviderWithAuth {...props}>
      <Probe />
    </ConvexProviderWithAuth>;
    return dispose;
  });
  return { auth: () => auth, client: () => resolvedClient, dispose };
}

function snapshotAuth(auth: ConvexAuthState) {
  return {
    isLoading: auth.isLoading,
    isAuthenticated: auth.isAuthenticated,
    isBackendRejected: auth.isBackendRejected,
  };
}

describe('ConvexProvider (auth-free core)', () => {
  test.each([
    ['undefined client', undefined],
    ['null client', null],
    ['client missing methods', { setAuth: () => {} }],
  ])('throws loudly for %s', (_label, badClient) => {
    expect(() =>
      createRoot(dispose => {
        const props: any = { client: badClient };
        <ConvexProvider {...props}>{null}</ConvexProvider>;
        dispose();
      }),
    ).toThrow(/ConvexProvider: `client` must be a ConvexClient instance/);
  });

  test('provides client and default unauthenticated state without auth', () => {
    const { client, calls } = createMockConvexClient();
    let auth!: ConvexAuthState;
    let resolvedClient: unknown;

    const Probe = () => {
      auth = useConvexAuth();
      resolvedClient = useConvexClient();
      return null;
    };

    const dispose = createRoot(dispose => {
      <ConvexProvider client={client}>
        <Probe />
      </ConvexProvider>;
      return dispose;
    });

    expect(resolvedClient).toBe(client);
    expect(calls.setAuth).toHaveLength(0);
    expect(snapshotAuth(auth)).toEqual({
      isLoading: false,
      isAuthenticated: false,
      isBackendRejected: false,
    });
    dispose();
  });
});

describe('ConvexProviderWithAuth configuration & outside-provider errors', () => {
  const { useAuth } = createMockAuthBridge();

  test.each([
    ['undefined client', undefined],
    ['null client', null],
    ['client without onUpdate', { setAuth: () => {} }],
  ])('throws loudly for %s', (_label, badClient) => {
    expect(() => mountWithAuth(badClient, useAuth)).toThrow(
      /ConvexProviderWithAuth: `client` must be a ConvexClient instance/,
    );
  });

  test('throws loudly when useAuth is not a function', () => {
    const { client } = createMockConvexClient();
    expect(() => mountWithAuth(client, undefined)).toThrow(
      /ConvexProviderWithAuth: `useAuth` must be a hook function/,
    );
  });

  test('useConvexClient and useConvexAuth throw outside provider', () => {
    createRoot(dispose => {
      expect(() => useConvexClient()).toThrow(/useConvexClient must be used/);
      expect(() => useConvexAuth()).toThrow(/useConvexAuth must be used/);
      dispose();
    });
  });
});

describe('ConvexProviderWithAuth lifecycle & edge cases', () => {
  test('invokes useAuth once at mount even across reactive updates', async () => {
    const { client } = createMockConvexClient();
    const bridge = createMockAuthBridge({
      isLoading: false,
      isAuthenticated: false,
    });
    let hookCalls = 0;

    const view = mountWithAuth(client, () => {
      hookCalls += 1;
      return bridge.useAuth();
    });

    expect(hookCalls).toBe(1);
    bridge.setIsAuthenticated(true);
    await flush();
    bridge.setSessionKey('org_2');
    await flush();
    expect(hookCalls).toBe(1);
    view.dispose();
  });

  test('stays loading and skips setAuth while Identity Provider loads', () => {
    const { client, calls } = createMockConvexClient();
    const bridge = createMockAuthBridge({ isLoading: true });
    const view = mountWithAuth(client, bridge.useAuth);

    expect(calls.setAuth).toHaveLength(0);
    expect(snapshotAuth(view.auth())).toEqual({
      isLoading: true,
      isAuthenticated: false,
      isBackendRejected: false,
    });
    view.dispose();
  });

  test('signed out clears Convex auth and reports unauthenticated', async () => {
    const { client, calls } = createMockConvexClient();
    const bridge = createMockAuthBridge({ isAuthenticated: false });
    const view = mountWithAuth(client, bridge.useAuth);

    expect(calls.setAuth).toHaveLength(1);
    expect(
      await calls.setAuth[0]!.fetchToken({ forceRefreshToken: false }),
    ).toBeNull();
    expect(snapshotAuth(view.auth())).toEqual({
      isLoading: false,
      isAuthenticated: false,
      isBackendRejected: false,
    });
    view.dispose();
  });

  test('distinguishes backend confirmation from backend token rejection', () => {
    const { client, calls } = createMockConvexClient();
    const bridge = createMockAuthBridge({ isAuthenticated: true });
    const view = mountWithAuth(client, bridge.useAuth);

    expect(snapshotAuth(view.auth())).toEqual({
      isLoading: true,
      isAuthenticated: false,
      isBackendRejected: false,
    });

    calls.setAuth[0]!.onChange(true);
    expect(snapshotAuth(view.auth())).toEqual({
      isLoading: false,
      isAuthenticated: true,
      isBackendRejected: false,
    });

    calls.setAuth[0]!.onChange(false);
    expect(snapshotAuth(view.auth())).toEqual({
      isLoading: false,
      isAuthenticated: false,
      isBackendRejected: true,
    });
    view.dispose();
  });

  test('Session Key switch resets to loading, forces refresh once, and drops stale callbacks/fetches', async () => {
    const { client, calls } = createMockConvexClient();
    let resolveDelayedA!: (token: string | null) => void;
    const bridge = createMockAuthBridge({
      isAuthenticated: true,
      sessionKey: 'user1:orgA',
      fetchAccessToken: ({ forceRefreshToken }) => {
        if (bridge.fetchCalls.length === 1) {
          return new Promise(resolve => {
            resolveDelayedA = resolve;
          });
        }
        return Promise.resolve(forceRefreshToken ? 'fresh-B' : 'cached-B');
      },
    });
    const view = mountWithAuth(client, bridge.useAuth);

    expect(calls.setAuth).toHaveLength(1);
    const pendingTokenA = calls.setAuth[0]!.fetchToken({
      forceRefreshToken: false,
    });
    calls.setAuth[0]!.onChange(true);
    expect(view.auth().isAuthenticated).toBe(true);

    // Switch tenant from orgA -> orgB while isAuthenticated stays true.
    bridge.setSessionKey('user1:orgB');
    await flush();

    // Immediately loading again until Convex confirms orgB.
    expect(snapshotAuth(view.auth())).toEqual({
      isLoading: true,
      isAuthenticated: false,
      isBackendRejected: false,
    });
    expect(calls.setAuth).toHaveLength(2);

    // Late confirmation / denial from orgA must be ignored!
    calls.setAuth[0]!.onChange(false);
    expect(view.auth().isLoading).toBe(true);
    expect(view.auth().isBackendRejected).toBe(false);

    // Late resolving fetch from orgA must resolve to null (stale generation).
    resolveDelayedA('stale-A-jwt');
    expect(await pendingTokenA).toBeNull();

    // First fetch for orgB must force refresh even when Convex asks for false.
    expect(
      await calls.setAuth[1]!.fetchToken({ forceRefreshToken: false }),
    ).toBe('fresh-B');
    expect(bridge.fetchCalls.at(-1)).toEqual({ forceRefreshToken: true });

    // Second fetch for orgB returns to normal forceRefreshToken behavior.
    expect(
      await calls.setAuth[1]!.fetchToken({ forceRefreshToken: false }),
    ).toBe('cached-B');
    expect(bridge.fetchCalls.at(-1)).toEqual({ forceRefreshToken: false });

    calls.setAuth[1]!.onChange(true);
    expect(view.auth().isAuthenticated).toBe(true);
    view.dispose();
  });

  test('never-rejecting fetcher invokes onAuthError and fails closed with null', async () => {
    const { client, calls } = createMockConvexClient();
    const observedErrors: unknown[] = [];
    const err = new Error('transient network failure');
    const bridge = createMockAuthBridge({
      isAuthenticated: true,
      fetchAccessToken: async () => {
        throw err;
      },
    });

    const view = mountWithAuth(client, bridge.useAuth, e => {
      observedErrors.push(e);
    });

    const token = await calls.setAuth[0]!.fetchToken({
      forceRefreshToken: false,
    });
    expect(token).toBeNull();
    expect(observedErrors).toEqual([err]);
    view.dispose();
  });

  test('bounded transient recovery retries up to 3 times on online/visibility events and resets on confirm', async () => {
    const windowHandlers = new Map<string, Set<() => void>>();
    const docHandlers = new Map<string, Set<() => void>>();
    const prevWindow = globalThis.window;
    const prevDoc = globalThis.document;

    globalThis.window = {
      addEventListener(evt: string, cb: () => void) {
        if (!windowHandlers.has(evt)) windowHandlers.set(evt, new Set());
        windowHandlers.get(evt)!.add(cb);
      },
      removeEventListener(evt: string, cb: () => void) {
        windowHandlers.get(evt)?.delete(cb);
      },
    } as unknown as Window & typeof globalThis;

    globalThis.document = {
      visibilityState: 'visible',
      addEventListener(evt: string, cb: () => void) {
        if (!docHandlers.has(evt)) docHandlers.set(evt, new Set());
        docHandlers.get(evt)!.add(cb);
      },
      removeEventListener(evt: string, cb: () => void) {
        docHandlers.get(evt)?.delete(cb);
      },
    } as unknown as Document;

    try {
      const { client, calls } = createMockConvexClient();
      const bridge = createMockAuthBridge({
        isAuthenticated: true,
        fetchAccessToken: async () => {
          throw new Error('offline');
        },
      });
      const view = mountWithAuth(client, bridge.useAuth);

      // Initial failure -> Convex gets null and reports false.
      await calls.setAuth[0]!.fetchToken({ forceRefreshToken: false });
      calls.setAuth[0]!.onChange(false);
      expect(view.auth().isBackendRejected).toBe(true);

      const fireOnline = () => {
        for (const cb of windowHandlers.get('online') ?? []) cb();
      };
      const fireVisible = () => {
        for (const cb of docHandlers.get('visibilitychange') ?? []) cb();
      };

      // Retry 1..3
      for (let i = 1; i <= 3; i++) {
        fireOnline();
        await flush();
        expect(calls.setAuth).toHaveLength(i + 1);
        await calls.setAuth[i]!.fetchToken({ forceRefreshToken: false });
        expect(bridge.fetchCalls.at(-1)).toEqual({ forceRefreshToken: true });
        calls.setAuth[i]!.onChange(false);
      }

      // 4th attempt is capped by MAX_TRANSIENT_AUTH_RETRIES = 3.
      fireVisible();
      await flush();
      expect(calls.setAuth).toHaveLength(4);

      view.dispose();
      expect(windowHandlers.get('online')?.size ?? 0).toBe(0);
      expect(docHandlers.get('visibilitychange')?.size ?? 0).toBe(0);
    } finally {
      globalThis.window = prevWindow;
      globalThis.document = prevDoc;
    }
  });

  test('a throwing useAuth fails closed, clears client auth, and notifies onAuthError', async () => {
    const { client, calls } = createMockConvexClient();
    const observed: unknown[] = [];
    const originalError = console.error;
    console.error = () => {};
    try {
      const view = mountWithAuth(
        client,
        () => {
          throw new Error('missing outer Identity Provider');
        },
        e => observed.push(e),
      );
      expect(calls.setAuth).toHaveLength(1);
      expect(
        await calls.setAuth[0]!.fetchToken({ forceRefreshToken: false }),
      ).toBeNull();
      expect(observed).toHaveLength(1);
      expect(snapshotAuth(view.auth())).toEqual({
        isLoading: false,
        isAuthenticated: false,
        isBackendRejected: false,
      });
      view.dispose();
      expect(calls.setAuth).toHaveLength(2);
    } finally {
      console.error = originalError;
    }
  });

  test('clears old client, resets auth synchronously before mounting replacement subtree, and clears active client on unmount', async () => {
    const first = createMockConvexClient();
    const second = createMockConvexClient();
    const bridge = createMockAuthBridge({ isAuthenticated: true });
    const [activeClient, setActiveClient] = createSignal(first.client);
    const listRef = { _type: 'query' } as unknown as FunctionReference<
      'query',
      'public',
      Record<string, never>,
      string[]
    >;
    const mountedClients: unknown[] = [];
    const authedOnClients: unknown[] = [];

    const AuthedProbe = () => {
      authedOnClients.push(useConvexClient());
      return null;
    };

    const Consumer = () => {
      mountedClients.push(useConvexClient());
      createQuery(listRef);
      return (
        <Authenticated>
          <AuthedProbe />
        </Authenticated>
      );
    };

    const dispose = createRoot(dispose => {
      <ConvexProviderWithAuth client={activeClient()} useAuth={bridge.useAuth}>
        <Consumer />
      </ConvexProviderWithAuth>;
      return dispose;
    });

    expect(first.calls.setAuth).toHaveLength(1);
    expect(mountedClients).toEqual([first.client]);
    expect(first.calls.onUpdate).toHaveLength(1);
    expect(first.calls.onUpdate[0]!.unsubscribed).toBe(false);
    expect(authedOnClients).toEqual([]);

    first.calls.setAuth[0]!.onChange(true);
    await flush();
    expect(authedOnClients).toEqual([first.client]);

    // Swap to replacement client while first client was confirmed authenticated:
    // <Authenticated> must NOT mount on second client until second confirms!
    setActiveClient(second.client);
    expect(mountedClients).toEqual([first.client, second.client]);
    expect(authedOnClients).toEqual([first.client]);

    await flush();
    expect(authedOnClients).toEqual([first.client]);

    // First client should have received null-fetcher cleanup before second bound,
    // and mounted child consumers must rebind to the replacement client.
    expect(first.calls.setAuth).toHaveLength(2);
    expect(
      await first.calls.setAuth[1]!.fetchToken({ forceRefreshToken: false }),
    ).toBeNull();
    expect(first.calls.onUpdate[0]!.unsubscribed).toBe(true);
    expect(second.calls.setAuth).toHaveLength(1);
    expect(second.calls.onUpdate).toHaveLength(1);

    // Only once second client confirms does <Authenticated> mount for second client.
    second.calls.setAuth[0]!.onChange(true);
    await flush();
    expect(authedOnClients).toEqual([first.client, second.client]);

    dispose();
    expect(second.calls.setAuth).toHaveLength(2);
    expect(
      await second.calls.setAuth[1]!.fetchToken({ forceRefreshToken: false }),
    ).toBeNull();
    expect(second.calls.onUpdate[0]!.unsubscribed).toBe(true);
  });

  test('fails closed and notifies onAuthError when a reactive adapter state read throws', async () => {
    const { client, calls } = createMockConvexClient();
    const [shouldThrow, setShouldThrow] = createSignal(false);
    const [signedIn, setSignedIn] = createSignal(true);
    const observedErrors: unknown[] = [];
    const boundaryErrors: unknown[] = [];
    const originalError = console.error;
    console.error = () => {};

    let auth!: ConvexAuthState;
    const Probe = () => {
      auth = useConvexAuth();
      return null;
    };

    try {
      const dispose = createRoot(dispose => {
        <ErrorBoundary
          fallback={err => {
            boundaryErrors.push(err);
            return null;
          }}
        >
          <ConvexProviderWithAuth
            client={client}
            onAuthError={e => observedErrors.push(e)}
            useAuth={() => ({
              isLoading: () => false,
              isAuthenticated: () => {
                if (shouldThrow()) {
                  throw new Error('session resource failed');
                }
                return signedIn();
              },
              fetchAccessToken: async () => 'jwt',
            })}
          >
            <Probe />
          </ConvexProviderWithAuth>
        </ErrorBoundary>;
        return dispose;
      });

      expect(calls.setAuth).toHaveLength(1);
      calls.setAuth[0]!.onChange(true);
      expect(auth.isAuthenticated).toBe(true);

      // Reactive accessor throws -> must fail closed, clear client, call onAuthError, and NOT hit ErrorBoundary.
      setShouldThrow(true);
      await flush();

      expect(boundaryErrors).toEqual([]);
      expect(observedErrors).toHaveLength(1);
      expect(calls.setAuth).toHaveLength(2);
      expect(
        await calls.setAuth[1]!.fetchToken({ forceRefreshToken: false }),
      ).toBeNull();
      expect(snapshotAuth(auth)).toEqual({
        isLoading: false,
        isAuthenticated: false,
        isBackendRejected: false,
      });

      // Recovery when the signal resolves again.
      setSignedIn(true);
      setShouldThrow(false);
      await flush();
      expect(calls.setAuth).toHaveLength(3);
      calls.setAuth[2]!.onChange(true);
      expect(auth.isAuthenticated).toBe(true);

      dispose();
    } finally {
      console.error = originalError;
    }
  });

  test('clears pre-existing client auth and keeps cleanup registered when useAuth throws', async () => {
    const first = createMockConvexClient();
    const second = createMockConvexClient();
    // Simulate a reused client that previously held an authenticated session.
    first.client.setAuth(
      async () => 'prior-user-token',
      () => {},
    );
    second.client.setAuth(
      async () => 'second-user-token',
      () => {},
    );

    const [activeClient, setActiveClient] = createSignal(first.client);
    const observedErrors: unknown[] = [];
    const originalError = console.error;
    console.error = () => {};

    let auth!: ConvexAuthState;
    const Probe = () => {
      auth = useConvexAuth();
      return null;
    };

    try {
      const dispose = createRoot(dispose => {
        <ConvexProviderWithAuth
          client={activeClient()}
          onAuthError={e => observedErrors.push(e)}
          useAuth={() => {
            throw new Error('bridge setup boom');
          }}
        >
          <Probe />
        </ConvexProviderWithAuth>;
        return dispose;
      });

      expect(observedErrors).toHaveLength(1);
      expect(snapshotAuth(auth)).toEqual({
        isLoading: false,
        isAuthenticated: false,
        isBackendRejected: false,
      });

      // Pre-existing credentials on first client must be wiped immediately.
      expect(first.calls.setAuth).toHaveLength(2);
      expect(
        await first.calls.setAuth[1]!.fetchToken({ forceRefreshToken: false }),
      ).toBeNull();

      // Swapping `props.client` while bridge is failed also clears the new client.
      setActiveClient(second.client);
      await flush();
      expect(second.calls.setAuth).toHaveLength(2);
      expect(
        await second.calls.setAuth[1]!.fetchToken({ forceRefreshToken: false }),
      ).toBeNull();

      // Unmounting clears the currently active client cleanly.
      dispose();
      expect(second.calls.setAuth).toHaveLength(3);
      expect(
        await second.calls.setAuth[2]!.fetchToken({ forceRefreshToken: false }),
      ).toBeNull();
    } finally {
      console.error = originalError;
    }
  });
});
