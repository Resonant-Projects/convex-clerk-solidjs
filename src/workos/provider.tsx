import type { ConvexClient } from 'convex/browser';
import { type Component, untrack } from 'solid-js';
import type { JSX } from '@solidjs/web';
import { type AuthBridgeState, ConvexProviderWithAuth } from '../index.js';
import type { UseWorkOSAuth } from './types.js';

function assertAccessor(value: unknown, fieldName: string): void {
  if (typeof value !== 'function') {
    throw new Error(
      `ConvexProviderWithAuthKit: \`useAuth().${fieldName}\` must be a reactive SolidJS Accessor function.`,
    );
  }
}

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
  const useAuth = untrack(() => props.useAuth);
  if (typeof useAuth !== 'function') {
    throw new Error(
      'ConvexProviderWithAuthKit: `useAuth` must be a hook function returning WorkOSAuth.',
    );
  }

  const bridgeUseAuth = (): AuthBridgeState => {
    const authkit = useAuth();
    assertAccessor(authkit.isLoading, 'isLoading');
    assertAccessor(authkit.user, 'user');
    if (authkit.organizationId !== undefined) {
      assertAccessor(authkit.organizationId, 'organizationId');
    }
    if (authkit.role !== undefined) {
      assertAccessor(authkit.role, 'role');
    }

    return {
      isLoading: () => Boolean(authkit.isLoading()),
      isAuthenticated: () => Boolean(authkit.user()),
      sessionKey: () => {
        const user = authkit.user();
        if (!user) return null;
        return JSON.stringify([
          user.id,
          authkit.organizationId?.() ?? null,
          authkit.role?.() ?? null,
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
