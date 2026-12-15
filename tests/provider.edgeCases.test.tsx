import { flush as flushSignals } from 'solid-js';
import { mount } from './harness/mount.js';
import { describe, expect, test } from 'bun:test';
import { Errored, createMemo, createRoot, createSignal } from 'solid-js';
import {
  ConvexProviderWithAuth,
  useConvexAuth,
  useConvexClient,
} from '../src/provider.js';
import type { ConvexAuthState } from '../src/types.js';
import { createMockAuthBridge, createMockConvexClient } from './helpers.js';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function snapshotAuth(auth: ConvexAuthState) {
  return {
    isLoading: auth.isLoading,
    isAuthenticated: auth.isAuthenticated,
    isBackendRejected: auth.isBackendRejected,
  };
}

describe('ConvexProviderWithAuth failure recovery & client replacement edge cases', () => {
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
        mount(() => (
          <Errored
            fallback={err => {
              boundaryErrors.push(err());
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
          </Errored>
        ));
        return dispose;
      });

      expect(calls.setAuth).toHaveLength(1);
      calls.setAuth[0]!.onChange(true);
      flushSignals();
      expect(auth.isAuthenticated).toBe(true);

      // Reactive accessor throws -> must fail closed, clear client, call onAuthError, and NOT hit Errored.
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
      flushSignals();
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
        mount(() => (
          <ConvexProviderWithAuth
            client={activeClient()}
            onAuthError={e => observedErrors.push(e)}
            useAuth={() => {
              throw new Error('bridge setup boom');
            }}
          >
            <Probe />
          </ConvexProviderWithAuth>
        ));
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

  test('suspends isAuthenticated synchronously on Session Key switch and clears inherited auth on loading replacement client', async () => {
    const first = createMockConvexClient();
    const second = createMockConvexClient();
    // Simulate prior session credentials installed on second client before swap.
    second.client.setAuth(
      async () => 'leaked-token',
      () => {},
    );

    const bridge = createMockAuthBridge({
      isAuthenticated: true,
      sessionKey: 'user:org_a',
    });
    const [activeClient, setActiveClient] = createSignal(first.client);
    let auth!: ConvexAuthState;
    const seenSecondClientSetAuthCountAtMount: number[] = [];

    const Probe = () => {
      auth = useConvexAuth();
      if (useConvexClient() === second.client) {
        seenSecondClientSetAuthCountAtMount.push(second.calls.setAuth.length);
      }
      return null;
    };

    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProviderWithAuth
          client={activeClient()}
          useAuth={bridge.useAuth}
        >
          <Probe />
        </ConvexProviderWithAuth>
      ));
      return dispose;
    });

    first.calls.setAuth[0]!.onChange(true);
    flushSignals();
    expect(auth.isAuthenticated).toBe(true);

    // Synchronously switching Session Key drops isAuthenticated before effects flush!
    bridge.setSessionKey('user:org_b');
    flushSignals();
    expect(auth.isAuthenticated).toBe(false);
    expect(auth.isLoading).toBe(true);
    await flush();
    first.calls.setAuth[1]!.onChange(true);
    flushSignals();
    expect(auth.isAuthenticated).toBe(true);

    // Swap to pre-authed second client while Identity Provider is loading:
    // incoming second client must be cleared synchronously BEFORE children mount!
    bridge.setIsLoading(true);
    await flush();
    setActiveClient(second.client);
    flushSignals();
    expect(seenSecondClientSetAuthCountAtMount).toEqual([2]);
    expect(
      await second.calls.setAuth[1]!.fetchToken({ forceRefreshToken: false }),
    ).toBeNull();

    dispose();
  });

  test('resets exhausted transient retry budget when client instance is replaced', async () => {
    const originalWindow = globalThis.window;
    const windowHandlers = new Map<string, Set<() => void>>();
    (globalThis as Record<string, unknown>).window = {
      addEventListener(event: string, fn: () => void) {
        if (!windowHandlers.has(event)) windowHandlers.set(event, new Set());
        windowHandlers.get(event)!.add(fn);
      },
      removeEventListener(event: string, fn: () => void) {
        windowHandlers.get(event)?.delete(fn);
      },
    };

    const first = createMockConvexClient();
    const second = createMockConvexClient();
    const [activeClient, setActiveClient] = createSignal(first.client);
    const bridge = createMockAuthBridge({
      isAuthenticated: true,
      sessionKey: 'same-session',
      fetchAccessToken: async () => {
        throw new Error('network down');
      },
    });

    try {
      const dispose = createRoot(dispose => {
        mount(() => (
          <ConvexProviderWithAuth
            client={activeClient()}
            useAuth={bridge.useAuth}
          >
            {null}
          </ConvexProviderWithAuth>
        ));
        return dispose;
      });

      const failCurrent = async (calls: typeof first.calls) => {
        const sub = calls.setAuth.at(-1)!;
        expect(await sub.fetchToken({ forceRefreshToken: false })).toBeNull();
        sub.onChange(false);
        flushSignals();
      };

      // Exhaust all 3 transient retries on first client.
      await failCurrent(first.calls);
      for (let i = 0; i < 3; i++) {
        for (const fn of windowHandlers.get('online') ?? []) fn();
        await flush();
        await failCurrent(first.calls);
      }
      const callsBeforeCap = first.calls.setAuth.length;
      for (const fn of windowHandlers.get('online') ?? []) fn();
      await flush();
      expect(first.calls.setAuth).toHaveLength(callsBeforeCap);

      // Swapping client resets retry budget even with the same Session Key.
      setActiveClient(second.client);
      await flush();
      expect(second.calls.setAuth).toHaveLength(1);
      await failCurrent(second.calls);
      for (const fn of windowHandlers.get('online') ?? []) fn();
      await flush();
      expect(second.calls.setAuth).toHaveLength(2);

      dispose();
    } finally {
      globalThis.window = originalWindow;
    }
  });
});

test('treats pending Solid auth accessors as session loading', async () => {
  const { client, calls } = createMockConvexClient();
  const session = Promise.withResolvers<string>();
  const [loading, setLoading] = createSignal(true);
  const authErrors: unknown[] = [];
  let auth!: ConvexAuthState;
  let sessionReads = 0;

  function Probe() {
    auth = useConvexAuth();
    return null;
  }

  const dispose = createRoot(dispose => {
    mount(() => (
      <ConvexProviderWithAuth
        client={client}
        onAuthError={error => authErrors.push(error)}
        useAuth={() => {
          const sessionKey = createMemo(() => session.promise);
          return {
            isLoading: loading,
            isAuthenticated: () => true,
            sessionKey: () => {
              sessionReads += 1;
              return sessionKey();
            },
            fetchAccessToken: async () => 'token',
          };
        }}
      >
        <Probe />
      </ConvexProviderWithAuth>
    ));
    return dispose;
  });

  expect(auth.isLoading).toBe(true);
  expect(sessionReads).toBe(0);
  expect(calls.setAuth).toHaveLength(0);
  setLoading(false);
  flushSignals();
  expect(sessionReads).toBeGreaterThan(0);
  expect(auth.isLoading).toBe(true);
  expect(auth.isAuthenticated).toBe(false);
  expect(auth.isBackendRejected).toBe(false);
  expect(calls.setAuth).toHaveLength(0);
  expect(authErrors).toEqual([]);

  session.resolve('user:org');
  await flush();
  expect(calls.setAuth).toHaveLength(1);
  expect(await calls.setAuth[0]!.fetchToken({ forceRefreshToken: false })).toBe(
    'token',
  );
  calls.setAuth[0]!.onChange(true);
  flushSignals();
  expect(auth.isAuthenticated).toBe(true);
  expect(authErrors).toEqual([]);
  dispose();
});
