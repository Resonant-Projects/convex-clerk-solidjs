import type { ConvexClient } from 'convex/browser';
import type { Component, JSX } from 'solid-js';
import {
  type AuthBridgeState,
  ConvexProviderWithAuth,
  safeAuthAccess,
} from '../index.js';
import type { UseWorkOSAuth } from './types.js';

export interface ConvexProviderWithAuthKitProps {
  /** A `ConvexClient` instance. */
  client: ConvexClient;
  /** WorkOS AuthKit hook returning reactive `WorkOSAuth` state. */
  useAuth: UseWorkOSAuth;
  /** Optional observer invoked when token retrieval or auth bridge setup throws. */
  onAuthError?: (error: unknown) => void;
  /** Child components that access Convex and Backend Auth State. */
  children: JSX.Element;
}

/**
 * Adapter bridging WorkOS AuthKit (`@workos-inc/authkit-js` or a custom
 * `UseWorkOSAuth` hook) onto `<ConvexProviderWithAuth>` with a Session Key
 * tracking `(user.id, organizationId, role)`.
 *
 * @param props - Provider props (`client`, `useAuth`, optional `onAuthError`, `children`)
 * @returns Provider element wrapping `props.children`
 */
export const ConvexProviderWithAuthKit: Component<
  ConvexProviderWithAuthKitProps
> = props => {
  if (typeof props.useAuth !== 'function') {
    throw new Error(
      'ConvexProviderWithAuthKit: `useAuth` must be a hook function returning WorkOSAuth.',
    );
  }

  const bridgeUseAuth = (): AuthBridgeState => {
    const authkit = props.useAuth();

    return {
      isLoading: () => Boolean(safeAuthAccess(authkit.isLoading)),
      isAuthenticated: () => Boolean(safeAuthAccess(authkit.user)),
      sessionKey: () => {
        const user = safeAuthAccess(authkit.user);
        if (!user) return null;
        return JSON.stringify([
          user.id,
          safeAuthAccess(authkit.organizationId) ?? null,
          safeAuthAccess(authkit.role) ?? null,
        ]);
      },
      fetchAccessToken: ({ forceRefreshToken }) =>
        authkit.getAccessToken({ forceRefresh: forceRefreshToken }),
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
