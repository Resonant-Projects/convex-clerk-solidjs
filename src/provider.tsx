import type { ConvexClient } from 'convex/browser';
import {
  Show,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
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
  assertValidConvexClient(props.client, 'ConvexProviderWithAuth');
  if (typeof props.useAuth !== 'function') {
    throw new Error(
      'ConvexProviderWithAuth: `useAuth` must be a hook function returning AuthBridgeState.',
    );
  }

  let auth: AuthBridgeState | null = null;
  try {
    auth = props.useAuth();
  } catch (error) {
    console.error('Error initializing Convex auth bridge:', error);
    reportAuthError(props.onAuthError, error);
  }

  // `null` = loading/verifying; `false` = unauthenticated/rejected; `true` = confirmed.
  const [backendAuth, setBackendAuth] = createSignal<boolean | null>(
    auth ? null : false,
  );
  const [retryNonce, setRetryNonce] = createSignal(0);

  let generation = 0;
  let activeClient: ConvexClient | null = null;
  let previousSnapshot: AuthEffectSnapshot | null = null;
  let hasAuthenticatedSession = false;
  let lastSessionKey: string | null | undefined;
  let hadFetchError = false;
  let retryCount = 0;
  let lastTriggeredRetryNonce = 0;

  if (auth) {
    const bridge = auth;

    createEffect(() => {
      const currentClient = props.client;
      assertValidConvexClient(currentClient, 'ConvexProviderWithAuth');

      const isLoading = bridge.isLoading();
      const isAuthenticated = bridge.isAuthenticated();
      const sessionKey = bridge.sessionKey?.();
      const currentRetryNonce = retryNonce();

      if (activeClient && activeClient !== currentClient) {
        clearConvexClientAuth(activeClient);
        activeClient = null;
      }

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
        setBackendAuth(null);
        return;
      }

      if (!isAuthenticated) {
        generation += 1;
        hasAuthenticatedSession = false;
        lastSessionKey = undefined;
        hadFetchError = false;
        retryCount = 0;
        lastTriggeredRetryNonce = currentRetryNonce;
        activeClient = currentClient;
        clearConvexClientAuth(currentClient);
        setBackendAuth(false);
        return;
      }

      const isRetry = currentRetryNonce !== lastTriggeredRetryNonce;
      lastTriggeredRetryNonce = currentRetryNonce;
      const isSessionSwitch =
        hasAuthenticatedSession && lastSessionKey !== sessionKey;
      if (!hasAuthenticatedSession || isSessionSwitch) {
        retryCount = 0;
      }
      hasAuthenticatedSession = true;
      lastSessionKey = sessionKey;
      hadFetchError = false;

      const myGen = ++generation;
      activeClient = currentClient;
      let forceNextFetchRefresh = isSessionSwitch || isRetry;

      // Immediately enter loading state so consumers unmount session-sensitive
      // UI until Convex confirms the token for the new configuration.
      setBackendAuth(null);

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
          setBackendAuth(() => backendConfirmed);
        },
      );
    });

    const triggerBoundedRecovery = () => {
      if (
        !hadFetchError ||
        bridge.isLoading() ||
        !bridge.isAuthenticated() ||
        backendAuth() !== false ||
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
      generation += 1;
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
      clearConvexClientAuth(activeClient ?? props.client);
    });
  }

  const contextValue: ConvexAuthState = {
    get isLoading() {
      return backendAuth() === null;
    },
    get isAuthenticated() {
      return backendAuth() === true;
    },
    get isBackendRejected() {
      return Boolean(
        auth &&
          !auth.isLoading() &&
          auth.isAuthenticated() &&
          backendAuth() === false,
      );
    },
  };

  const validClient = createMemo(() => {
    assertValidConvexClient(props.client, 'ConvexProviderWithAuth');
    return props.client;
  });

  return (
    <Show when={validClient()} keyed>
      {currentClient => (
        <ConvexClientContext.Provider value={currentClient}>
          <ConvexAuthContext.Provider value={contextValue}>
            {props.children}
          </ConvexAuthContext.Provider>
        </ConvexClientContext.Provider>
      )}
    </Show>
  );
};
