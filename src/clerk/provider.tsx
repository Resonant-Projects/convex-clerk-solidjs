import type { ConvexClient } from 'convex/browser';
import { type Component, untrack } from 'solid-js';
import type { JSX } from '@solidjs/web';
import {
  type AuthBridgeState,
  ConvexProviderWithAuth,
  safeAuthAccess,
} from '../index.js';
import type { UseClerkAuth } from './types.js';

export interface ConvexProviderWithClerkProps {
  /** A `ConvexClient` instance. */
  client: ConvexClient;
  /** Clerk's `useAuth` hook from `@resonant-projects/clerk-solidjs`. */
  useAuth: UseClerkAuth;
  /** Optional observer invoked when token retrieval or auth bridge setup throws. */
  onAuthError?: (error: unknown) => void;
  /** Child components that access Convex and Backend Auth State. */
  children: JSX.Element;
}

/**
 * Adapter bridging Clerk's `useAuth()` hook onto `<ConvexProviderWithAuth>`
 * using Clerk's `'convex'` JWT template and a Session Key tracking
 * `(userId, orgId, orgRole)`.
 *
 * @param props - Provider props (`client`, `useAuth`, optional `onAuthError`, `children`)
 * @returns Provider element wrapping `props.children`
 */
export const ConvexProviderWithClerk: Component<
  ConvexProviderWithClerkProps
> = props => {
  const useAuth = untrack(() => props.useAuth);
  if (typeof useAuth !== 'function') {
    throw new Error(
      "ConvexProviderWithClerk: `useAuth` must be Clerk's useAuth hook from @resonant-projects/clerk-solidjs.",
    );
  }

  const bridgeUseAuth = (): AuthBridgeState => {
    const clerk = useAuth();

    return {
      isLoading: () => !safeAuthAccess(clerk.isLoaded),
      isAuthenticated: () => Boolean(safeAuthAccess(clerk.isSignedIn)),
      sessionKey: () =>
        JSON.stringify([
          safeAuthAccess(clerk.userId) ?? null,
          safeAuthAccess(clerk.orgId) ?? null,
          safeAuthAccess(clerk.orgRole) ?? null,
        ]),
      fetchAccessToken: ({ forceRefreshToken }) =>
        clerk.getToken({
          template: 'convex',
          skipCache: forceRefreshToken,
        }),
    };
  };

  return (
    <ConvexProviderWithAuth
      client={props.client}
      useAuth={bridgeUseAuth}
      onAuthError={props.onAuthError}
    >
      {props.children}
    </ConvexProviderWithAuth>
  );
};
