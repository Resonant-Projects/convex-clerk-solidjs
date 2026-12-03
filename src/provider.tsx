import type { ConvexClient } from 'convex/browser';
import {
  Show,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  untrack,
} from 'solid-js';
import type { Component, JSX } from 'solid-js';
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
    assertValidConvexClient(props.client, 'ConvexProvider');
    return props.client;
  });

  return (
    <Show when={validClient()} keyed>
      {currentClient => (
        <ConvexClientContext.Provider value={currentClient}>
          <ConvexAuthContext.Provider value={DEFAULT_UNAUTHENTICATED_STATE}>
            {props.children}
          </ConvexAuthContext.Provider>
        </ConvexClientContext.Provider>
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

function safeReadBridgeFlags(bridge: AuthBridgeState): {
  isLoading: boolean;
  isAuthenticated: boolean;
  sessionKey: string | null | undefined;
  ok: boolean;
} {
  try {
    return {
      isLoading: bridge.isLoading(),
      isAuthenticated: bridge.isAuthenticated(),
      sessionKey: bridge.sessionKey?.(),
      ok: true,
    };
  } catch {
    return {
      isLoading: false,
      isAuthenticated: false,
      sessionKey: undefined,
      ok: false,
    };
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
    assertValidConvexClient(props.client, 'ConvexProviderWithAuth');
    const nextClient = props.client;

    if (mountedClient && mountedClient !== nextClient) {
      const prevClient = mountedClient;
      mountedClient = nextClient;
      untrack(() => {
        clearConvexClientAuth(prevClient);
        activeClient = null;
        const flags = auth ? safeReadBridgeFlags(auth) : null;
        if (!flags?.ok || flags.isLoading || !flags.isAuthenticated) {
          clearConvexClientAuth(nextClient);
          activeClient = nextClient;
        }
      });
    }

    return nextClient;
  });
  // Validate initial client and useAuth eagerly at mount before setting up state.
  const initialClient = validClient();

  if (typeof props.useAuth !== 'function') {
    throw new Error(
      'ConvexProviderWithAuth: `useAuth` must be a hook function returning AuthBridgeState.',
    );
  }

  try {
    auth = props.useAuth();
  } catch (error) {
    console.error('Error initializing Convex auth bridge:', error);
    reportAuthError(props.onAuthError, error);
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

  createEffect(() => {
    const currentClient = validClient();

    if (activeClient && activeClient !== currentClient) {
      clearConvexClientAuth(activeClient);
      activeClient = null;
    }

    if (!auth) {
      if (activeClient !== currentClient) {
        resetSignedOutState(currentClient, { clearSnapshot: true });
      } else {
        setBackendAuthState({
          client: currentClient,
          sessionKey: undefined,
          status: false,
        });
      }
      return;
    }

    const bridge = auth;

    let isLoading: boolean;
    let isAuthenticated: boolean;
    let sessionKey: string | null | undefined;

    try {
      isLoading = bridge.isLoading();
      isAuthenticated = bridge.isAuthenticated();
      sessionKey = bridge.sessionKey?.();
    } catch (error) {
      resetSignedOutState(currentClient, { clearSnapshot: true });
      console.error('Error reading Convex auth state:', error);
      reportAuthError(props.onAuthError, error);
      return;
    }

    const currentRetryNonce = retryNonce();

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
      resetSignedOutState(currentClient, { syncRetryNonce: currentRetryNonce });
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
          const token = await bridge.fetchAccessToken({
            forceRefreshToken: shouldForce,
          });
          if (myGen !== generation) {
            return null;
          }
          return token ?? null;
        } catch (error) {
          if (myGen === generation) {
            hadFetchError = true;
            reportAuthError(props.onAuthError, error);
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
  });

  if (auth) {
    const bridge = auth;

    const triggerBoundedRecovery = () => {
      const flags = safeReadBridgeFlags(bridge);
      const currentEntry = backendAuthState();
      if (
        !hadFetchError ||
        !flags.ok ||
        flags.isLoading ||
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

    onCleanup(() => {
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
    });
  }

  onCleanup(() => {
    generation += 1;
    clearConvexClientAuth(activeClient ?? props.client);
  });

  const createScopedAuthContext = (
    targetClient: ConvexClient,
  ): ConvexAuthState => {
    const getStatusForClient = (): boolean | null => {
      if (!auth) {
        return false;
      }
      const flags = safeReadBridgeFlags(auth);
      if (!flags.ok) {
        return false;
      }
      if (flags.isLoading) {
        return null;
      }
      if (!flags.isAuthenticated) {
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
        const flags = safeReadBridgeFlags(auth);
        return flags.ok && !flags.isLoading && flags.isAuthenticated;
      },
    };
  };

  return (
    <Show when={validClient()} keyed>
      {currentClient => (
        <ConvexClientContext.Provider value={currentClient}>
          <ConvexAuthContext.Provider
            value={createScopedAuthContext(currentClient)}
          >
            {props.children}
          </ConvexAuthContext.Provider>
        </ConvexClientContext.Provider>
      )}
    </Show>
  );
};
