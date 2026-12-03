import type { ConvexClient } from 'convex/browser';
import { type Context, createContext, useContext } from 'solid-js';
import type { ConvexAuthState } from './types.js';

export const ConvexClientContext: Context<ConvexClient | undefined> =
  createContext<ConvexClient>();

export const ConvexAuthContext: Context<ConvexAuthState | undefined> =
  createContext<ConvexAuthState>();

export const DEFAULT_UNAUTHENTICATED_STATE: ConvexAuthState = {
  isLoading: false,
  isAuthenticated: false,
  isBackendRejected: false,
};

/**
 * Retrieve the `ConvexClient` provided by `<ConvexProvider>` or
 * `<ConvexProviderWithAuth>`.
 *
 * @returns The `ConvexClient` instance from Solid context
 * @throws Error if called outside `<ConvexProvider>` or `<ConvexProviderWithAuth>`
 */
export function useConvexClient(): ConvexClient {
  const ctx = useContext(ConvexClientContext);
  if (!ctx) {
    throw new Error(
      'useConvexClient must be used within <ConvexProvider> or <ConvexProviderWithAuth>',
    );
  }
  return ctx;
}

/**
 * Retrieve the current Backend Auth State from `<ConvexProvider>` or
 * `<ConvexProviderWithAuth>`. Inside unauthenticated `<ConvexProvider>`,
 * returns `{ isLoading: false, isAuthenticated: false, isBackendRejected: false }`.
 *
 * @returns Reactive `ConvexAuthState` object
 * @throws Error if called outside `<ConvexProvider>` or `<ConvexProviderWithAuth>`
 */
export function useConvexAuth(): ConvexAuthState {
  const ctx = useContext(ConvexAuthContext);
  if (!ctx) {
    throw new Error(
      'useConvexAuth must be used within <ConvexProvider> or <ConvexProviderWithAuth>',
    );
  }
  return ctx;
}

/**
 * Validate that `client` looks like a `ConvexClient` instance at mount time.
 *
 * @param client - Candidate client prop
 * @param componentName - Component name for error messages
 */
export function assertValidConvexClient(
  client: unknown,
  componentName: string,
): asserts client is ConvexClient {
  if (
    !client ||
    typeof (client as { setAuth?: unknown }).setAuth !== 'function' ||
    typeof (client as { onUpdate?: unknown }).onUpdate !== 'function'
  ) {
    throw new Error(
      `${componentName}: \`client\` must be a ConvexClient instance. Check that your Convex deployment URL (e.g. VITE_CONVEX_URL) is set.`,
    );
  }
}

/**
 * Reset auth configuration on `ConvexClient` via `setAuth(async () => null)`.
 * `ConvexClient` does not expose `clearAuth()`, and passing a null-returning
 * fetcher cancels timers and invalidates in-flight fetches in `AuthenticationManager`.
 *
 * @param client - Active `ConvexClient` instance to clear
 */
export function clearConvexClientAuth(client: ConvexClient): void {
  try {
    client.setAuth(
      async () => null,
      () => {},
    );
  } catch (error) {
    console.error('Error clearing Convex auth:', error);
  }
}
