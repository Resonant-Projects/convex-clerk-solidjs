import type { ConvexClient } from 'convex/browser';
import {
  NotReadyError,
  Show,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onSettled,
  untrack,
} from 'solid-js';
import type { Component } from 'solid-js';
import type { JSX } from '@solidjs/web';
import {
  ConvexAuthContext,
  ConvexClientContext,
  DEFAULT_UNAUTHENTICATED_STATE,
  assertValidConvexClient,
  clearConvexClientAuth,
} from './context.js';
export { useConvexAuth, useConvexClient } from './context.js';
import type { AuthBridgeState, ConvexAuthState, UseAuth } from './types.js';

const MAX_TRANSIENT_AUTH_RETRIES = 3;

export interface ConvexProviderProps {
  /** A `ConvexClient` instance (should remain stable for the provider lifetime). */
  client: ConvexClient;
  /** Child components that consume Convex queries, mutations, or actions. */
  children: JSX.Element;
}

export interface ConvexProviderWithAuthProps {
  /** A `ConvexClient` instance (at most one auth-owning provider per client). */
  client: ConvexClient;
  /** Identity Provider hook returning reactive `AuthBridgeState` accessors. */
  useAuth: UseAuth;
  /** Optional observer invoked when token retrieval or auth bridge setup throws. */
  onAuthError?: (error: unknown) => void;
  /** Child components that access Convex and Backend Auth State. */
  children: JSX.Element;
}

function reportAuthError(
  onAuthError: ((error: unknown) => void) | undefined,
  error: unknown,
): void {
  if (!onAuthError) return;
  try {
    onAuthError(error);
  } catch (observerError) {
    console.error('Error in onAuthError handler:', observerError);
  }
}

/**
 * Provide a `ConvexClient` to descendant components without authentication.
 * `useConvexAuth()` inside this provider always reports unauthenticated.
 *
 * @param props - Provider props containing `client` and `children`
 * @returns Provider element wrapping `props.children`
 */
export const ConvexProvider: Component<ConvexProviderProps> = props => {
  const validClient = createMemo(() => {
    const client = props.client;
    assertValidConvexClient(client, 'ConvexProvider');
    return client;
  });
  untrack(validClient);

  return (
    <Show when={validClient()} keyed>
      {currentClient => (
        <ConvexClientContext value={currentClient}>
          <ConvexAuthContext value={DEFAULT_UNAUTHENTICATED_STATE}>
            {props.children}
          </ConvexAuthContext>
        </ConvexClientContext>
      )}
    </Show>
  );
};

interface AuthEffectSnapshot {
  isLoading: boolean;
  isAuthenticated: boolean;
  sessionKey: string | null | undefined;
  client: ConvexClient;
  retryNonce: number;
}

interface ScopedBackendAuthState {
  client: ConvexClient;
  sessionKey: string | null | undefined;
  status: boolean | null;
}

type BridgeFlags =
  | { kind: 'loading' }
  | { kind: 'error'; error: unknown }
  | {
      kind: 'ready';
      isAuthenticated: boolean;
      sessionKey: string | null | undefined;
    };

function readBridgeFlags(bridge: AuthBridgeState): BridgeFlags {
  try {
    if (bridge.isLoading()) return { kind: 'loading' };
    const isAuthenticated = bridge.isAuthenticated();
    return {
      kind: 'ready',
      isAuthenticated,
      sessionKey: isAuthenticated ? bridge.sessionKey?.() : undefined,
    };
  } catch (error) {
    return error instanceof NotReadyError
      ? { kind: 'loading' }
      : { kind: 'error', error };
  }
}

/**
 * Provider-agnostic Auth Bridge connecting an Identity Provider's `useAuth` hook
 * to a `ConvexClient` and exposing Backend Auth State via `useConvexAuth()`.
 *
 * @param props - Provider props (`client`, `useAuth`, optional `onAuthError`, `children`)
 * @returns Provider element wrapping `props.children`
 */
export const ConvexProviderWithAuth: Component<
  ConvexProviderWithAuthProps
> = props => {
  let auth: AuthBridgeState | null = null;
  let mountedClient: ConvexClient | null = null;
  let activeClient: ConvexClient | null = null;

  const validClient = createMemo(() => {
    const nextClient = props.client;
    assertValidConvexClient(nextClient, 'ConvexProviderWithAuth');

    if (mountedClient && mountedClient !== nextClient) {
      const prevClient = mountedClient;
      mountedClient = nextClient;
      untrack(() => {
        clearConvexClientAuth(prevClient);
        activeClient = null;
        const flags = auth ? readBridgeFlags(auth) : null;
        if (flags?.kind !== 'ready' || !flags.isAuthenticated) {
          clearConvexClientAuth(nextClient);
          activeClient = nextClient;
        }
      });
    }

    return nextClient;
  });
  // Validate initial client and useAuth eagerly at mount before setting up state.
  const initialClient = untrack(validClient);
  const useAuth = untrack(() => props.useAuth);
  const report = (error: unknown) =>
    reportAuthError(
      untrack(() => props.onAuthError),
      error,
    );

  if (typeof useAuth !== 'function') {
    throw new Error(
      'ConvexProviderWithAuth: `useAuth` must be a hook function returning AuthBridgeState.',
    );
  }

  try {
    auth = useAuth();
  } catch (error) {
    console.error('Error initializing Convex auth bridge:', error);
    report(error);
  }

  mountedClient = initialClient;

  // Scope Backend Auth State to both the ConvexClient instance and Session Key
  // that received confirmation so client/session switches drop auth synchronously.
  const [backendAuthState, setBackendAuthState] =
    createSignal<ScopedBackendAuthState | null>(null);
  const [retryNonce, setRetryNonce] = createSignal(0);

  let generation = 0;
  let previousSnapshot: AuthEffectSnapshot | null = null;
  let hasAuthenticatedSession = false;
  let lastAuthClient: ConvexClient | null = null;
  let lastSessionKey: string | null | undefined;
  let hadFetchError = false;
  // Retry budget is scoped per (client, session): reset on session or client switch.
  let retryCount = 0;
  let lastTriggeredRetryNonce = 0;

  const resetSignedOutState = (
    currentClient: ConvexClient,
    options?: { clearSnapshot?: boolean; syncRetryNonce?: number },
  ) => {
    generation += 1;
    if (options?.clearSnapshot) {
      previousSnapshot = null;
    }
    hasAuthenticatedSession = false;
    lastAuthClient = null;
    lastSessionKey = undefined;
    hadFetchError = false;
    retryCount = 0;
    if (options?.syncRetryNonce !== undefined) {
      lastTriggeredRetryNonce = options.syncRetryNonce;
    }
    activeClient = currentClient;
    clearConvexClientAuth(currentClient);
    setBackendAuthState({
      client: currentClient,
      sessionKey: undefined,
      status: false,
    });
  };

  // Wipe any credentials on a reused client immediately when `useAuth()` throws.
  if (!auth) {
    resetSignedOutState(initialClient, { clearSnapshot: true });
  }

  createEffect(
    () => {
      const client = validClient();
      if (!auth) return { kind: 'absent' as const, client };

      const flags = readBridgeFlags(auth);
      if (flags.kind === 'error') return { ...flags, client };

      return {
        kind: 'ready' as const,
        bridge: auth,
        client,
        isLoading: flags.kind === 'loading',
        isAuthenticated: flags.kind === 'ready' && flags.isAuthenticated,
        sessionKey: flags.kind === 'ready' ? flags.sessionKey : undefined,
        retryNonce: retryNonce(),
      };
    },
    input => {
      const { client: currentClient } = input;
      if (activeClient && activeClient !== currentClient) {
        clearConvexClientAuth(activeClient);
        activeClient = null;
      }

      if (input.kind !== 'ready') {
        if (input.kind === 'error') {
          resetSignedOutState(currentClient, { clearSnapshot: true });
          console.error('Error reading Convex auth state:', input.error);
          report(input.error);
        } else if (activeClient !== currentClient) {
          resetSignedOutState(currentClient, { clearSnapshot: true });
        }
        return;
      }

      const {
        bridge,
        isLoading,
        isAuthenticated,
        sessionKey,
        retryNonce: currentRetryNonce,
      } = input;
      if (
        previousSnapshot &&
        previousSnapshot.isLoading === isLoading &&
        previousSnapshot.isAuthenticated === isAuthenticated &&
        previousSnapshot.sessionKey === sessionKey &&
        previousSnapshot.client === currentClient &&
        previousSnapshot.retryNonce === currentRetryNonce
      ) {
        return;
      }

      previousSnapshot = {
        isLoading,
        isAuthenticated,
        sessionKey,
        client: currentClient,
        retryNonce: currentRetryNonce,
      };

      if (isLoading) {
        generation += 1;
        hadFetchError = false;
        activeClient = currentClient;
        setBackendAuthState({
          client: currentClient,
          sessionKey: undefined,
          status: null,
        });
        return;
      }

      if (!isAuthenticated) {
        resetSignedOutState(currentClient, {
          syncRetryNonce: currentRetryNonce,
        });
        return;
      }

      const isRetry = currentRetryNonce !== lastTriggeredRetryNonce;
      lastTriggeredRetryNonce = currentRetryNonce;
      const isClientSwitch =
        lastAuthClient !== null && lastAuthClient !== currentClient;
      const isSessionSwitch =
        hasAuthenticatedSession && lastSessionKey !== sessionKey;
      if (!hasAuthenticatedSession || isSessionSwitch || isClientSwitch) {
        retryCount = 0;
      }
      hasAuthenticatedSession = true;
      lastAuthClient = currentClient;
      lastSessionKey = sessionKey;
      hadFetchError = false;

      const myGen = ++generation;
      activeClient = currentClient;
      let forceNextFetchRefresh = isSessionSwitch || isRetry;

      // Immediately enter loading state so consumers unmount session-sensitive
      // UI until Convex confirms the token for the new configuration.
      setBackendAuthState({
        client: currentClient,
        sessionKey,
        status: null,
      });

      currentClient.setAuth(
        async ({ forceRefreshToken }) => {
          if (myGen !== generation) {
            return null;
          }
          const shouldForce = forceRefreshToken || forceNextFetchRefresh;
          forceNextFetchRefresh = false;

          try {
            const token = await untrack(() =>
              bridge.fetchAccessToken({ forceRefreshToken: shouldForce }),
            );
            if (myGen !== generation) {
              return null;
            }
            return token ?? null;
          } catch (error) {
            if (myGen === generation) {
              hadFetchError = true;
              report(error);
            }
            return null;
          }
        },
        backendConfirmed => {
          if (myGen !== generation) {
            return;
          }
          if (backendConfirmed) {
            hadFetchError = false;
            retryCount = 0;
          }
          setBackendAuthState({
            client: currentClient,
            sessionKey,
            status: backendConfirmed,
          });
        },
      );
    },
  );

  if (auth) {
    const bridge = auth;

    const triggerBoundedRecovery = () => {
      const flags = readBridgeFlags(bridge);
      const currentEntry = backendAuthState();
      if (
        !hadFetchError ||
        flags.kind !== 'ready' ||
        !flags.isAuthenticated ||
        !currentEntry ||
        currentEntry.status !== false ||
        retryCount >= MAX_TRANSIENT_AUTH_RETRIES
      ) {
        return;
      }
      retryCount += 1;
      hadFetchError = false;
      setRetryNonce(n => n + 1);
    };

    const onVisibilityChange = () => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible'
      ) {
        triggerBoundedRecovery();
      }
    };

    onSettled(() => {
      if (
        typeof window !== 'undefined' &&
        typeof window.addEventListener === 'function'
      ) {
        window.addEventListener('online', triggerBoundedRecovery);
      }
      if (
        typeof document !== 'undefined' &&
        typeof document.addEventListener === 'function'
      ) {
        document.addEventListener('visibilitychange', onVisibilityChange);
      }
      return () => {
        if (
          typeof window !== 'undefined' &&
          typeof window.removeEventListener === 'function'
        ) {
          window.removeEventListener('online', triggerBoundedRecovery);
        }
        if (
          typeof document !== 'undefined' &&
          typeof document.removeEventListener === 'function'
        ) {
          document.removeEventListener('visibilitychange', onVisibilityChange);
        }
      };
    });
  }

  onCleanup(() => {
    generation += 1;
    clearConvexClientAuth(activeClient ?? initialClient);
  });

  const createScopedAuthContext = (
    targetClient: ConvexClient,
  ): ConvexAuthState => {
    const getStatusForClient = (): boolean | null => {
      if (!auth) {
        return false;
      }
      const flags = readBridgeFlags(auth);
      if (flags.kind === 'loading') {
        return null;
      }
      if (flags.kind === 'error' || !flags.isAuthenticated) {
        return false;
      }
      const entry = backendAuthState();
      if (!entry || entry.client !== targetClient) {
        return null;
      }
      if (entry.status === true && entry.sessionKey !== flags.sessionKey) {
        return null;
      }
      return entry.status;
    };

    return {
      get isLoading() {
        return getStatusForClient() === null;
      },
      get isAuthenticated() {
        return getStatusForClient() === true;
      },
      get isBackendRejected() {
        if (!auth || getStatusForClient() !== false) {
          return false;
        }
        const flags = readBridgeFlags(auth);
        return flags.kind === 'ready' && flags.isAuthenticated;
      },
    };
  };

  return (
    <Show when={validClient()} keyed>
      {currentClient => (
        <ConvexClientContext value={currentClient}>
          <ConvexAuthContext value={createScopedAuthContext(currentClient)}>
            {props.children}
          </ConvexAuthContext>
        </ConvexClientContext>
      )}
    </Show>
  );
};
