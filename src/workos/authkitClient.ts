import type {
  LoginRequiredError,
  RefreshError,
  User,
} from '@workos-inc/authkit-js';
import { batch, createSignal } from 'solid-js';
import type {
  CreateWorkOSAuthKitAdapterOptions,
  WorkOSAuthKitAdapter,
  WorkOSClient,
  WorkOSGetClaimsFn,
} from './types.js';

interface AuthKitRuntimeConstructors {
  LoginRequiredError?: typeof LoginRequiredError;
  RefreshError?: typeof RefreshError;
}

function isTerminalAuthKitError(
  error: unknown,
  ctors: AuthKitRuntimeConstructors,
): boolean {
  if (ctors.LoginRequiredError && error instanceof ctors.LoginRequiredError) {
    return true;
  }
  if (ctors.RefreshError && error instanceof ctors.RefreshError) {
    return !error.isTransient;
  }
  if (error instanceof Error) {
    if (
      error.name === 'LoginRequiredError' ||
      error.constructor?.name === 'LoginRequiredError' ||
      error.message === 'No access token available'
    ) {
      return true;
    }
    if (
      error.name === 'RefreshError' ||
      error.constructor?.name === 'RefreshError' ||
      error.constructor?.name === 'RefreshTimeoutError'
    ) {
      return (error as { isTransient?: boolean }).isTransient === false;
    }
  }
  return false;
}

/**
 * Create a reactive SolidJS session adapter over `@workos-inc/authkit-js`'s
 * `createClient()`. Lazily loads `@workos-inc/authkit-js` in the browser so
 * importing `@resonant-projects/convex-solidjs/workos` stays optional-peer safe
 * and SSR-safe. Chains user callbacks (`onRefresh`, `onRefreshFailure`,
 * `onRedirectCallback`), derives organization/role claims for the Session Key,
 * and maps terminal AuthKit errors to `null` while allowing transient errors to
 * trigger `<ConvexProviderWithAuth>`'s bounded recovery.
 *
 * @param options - AuthKit client configuration and optional test factories
 * @returns `WorkOSAuthKitAdapter` with `useAuth` for `<ConvexProviderWithAuthKit>`
 */
export function createWorkOSAuthKitAdapter(
  options: CreateWorkOSAuthKitAdapterOptions,
): WorkOSAuthKitAdapter {
  const isBrowser = typeof window !== 'undefined';
  const [isLoading, setIsLoading] = createSignal(isBrowser);
  const [user, setUser] = createSignal<User | null>(null);
  const [organizationId, setOrganizationId] = createSignal<string | undefined>(
    undefined,
  );
  const [role, setRole] = createSignal<string | undefined>(undefined);
  const [clientSignal, setClientSignal] = createSignal<WorkOSClient | null>(
    null,
  );

  const userCallbacks = options.clientOptions;

  let disposed = false;
  let sessionEpoch = 0;
  let lastExplicitOrgToken: string | null = null;
  let lastExplicitOrgId: string | undefined;
  let createdInstance: WorkOSClient | null = null;
  let getClaimsFn: WorkOSGetClaimsFn | undefined = options.getClaimsFn;
  const runtimeCtors: AuthKitRuntimeConstructors = {};

  const stopReArmedAutoRefresh = () => {
    const instance = createdInstance;
    if (!disposed || !instance) return;
    // In authkit-js@0.20.5, an in-flight automatic refresh schedules its next
    // timeout inside `.finally()` after `onRefresh`/`onRefreshFailure` runs;
    // yield to a macrotask so `dispose()` clears that newly armed timer too.
    setTimeout(() => {
      instance.dispose();
    }, 0);
  };

  const clearSessionState = () => {
    sessionEpoch += 1;
    lastExplicitOrgToken = null;
    lastExplicitOrgId = undefined;
    batch(() => {
      setUser(null);
      setOrganizationId(undefined);
      setRole(undefined);
    });
  };

  const applyClaimsFromToken = (
    accessToken: string,
    explicitOrgId?: string,
  ) => {
    if (explicitOrgId !== undefined) {
      lastExplicitOrgToken = accessToken;
      lastExplicitOrgId = explicitOrgId;
    } else if (lastExplicitOrgToken !== accessToken) {
      lastExplicitOrgToken = null;
      lastExplicitOrgId = undefined;
    }

    const fallbackOrgId =
      explicitOrgId ??
      (accessToken === lastExplicitOrgToken ? lastExplicitOrgId : undefined);

    batch(() => {
      if (!getClaimsFn) {
        setOrganizationId(fallbackOrgId);
        setRole(undefined);
        return;
      }
      try {
        const claims = getClaimsFn(accessToken);
        setOrganizationId(explicitOrgId ?? claims.org_id ?? fallbackOrgId);
        setRole(claims.role ?? claims.roles?.[0]);
      } catch {
        setOrganizationId(fallbackOrgId);
        setRole(undefined);
      }
    });
  };

  const hydrateCurrentSession = async (instance: WorkOSClient) => {
    const myEpoch = ++sessionEpoch;
    const currentUser = instance.getUser();
    // authkit-js@0.20.5 does not expose whether a cookie-backed session timed
    // out waiting on its refresh lock (`hasSessionCookie`/`_state` are private),
    // so when `getUser()` is null we reset to signed-out rather than forcing an
    // eager refresh loop on signed-out visitors.
    if (!currentUser) {
      clearSessionState();
      return;
    }
    try {
      const token = await instance.getAccessToken();
      if (!disposed && myEpoch === sessionEpoch) {
        batch(() => {
          setUser(currentUser);
          if (token) {
            applyClaimsFromToken(token);
          }
        });
      }
    } catch (error) {
      if (!disposed && myEpoch === sessionEpoch) {
        if (isTerminalAuthKitError(error, runtimeCtors)) {
          clearSessionState();
        } else {
          setUser(currentUser);
        }
      }
    }
  };

  const ready: Promise<void> = isBrowser
    ? (async () => {
        try {
          let createClientFn = options.createClientFn;
          if (!createClientFn || !getClaimsFn) {
            const mod = await import('@workos-inc/authkit-js');
            createClientFn ??= mod.createClient;
            getClaimsFn ??= mod.getClaims;
            runtimeCtors.LoginRequiredError = mod.LoginRequiredError;
            runtimeCtors.RefreshError = mod.RefreshError;
          }

          const instance = await createClientFn(options.clientId, {
            ...userCallbacks,
            onBeforeAutoRefresh: () => {
              if (disposed) {
                stopReArmedAutoRefresh();
                return false;
              }
              return userCallbacks?.onBeforeAutoRefresh
                ? userCallbacks.onBeforeAutoRefresh()
                : true;
            },
            onRedirectCallback: params => {
              if (disposed) {
                stopReArmedAutoRefresh();
              } else {
                sessionEpoch += 1;
                batch(() => {
                  setUser(params.user);
                  applyClaimsFromToken(
                    params.accessToken,
                    params.organizationId,
                  );
                });
              }
              userCallbacks?.onRedirectCallback?.(params);
            },
            onRefresh: res => {
              if (disposed) {
                stopReArmedAutoRefresh();
              } else {
                sessionEpoch += 1;
                batch(() => {
                  setUser(res.user);
                  applyClaimsFromToken(res.accessToken, res.organizationId);
                });
              }
              userCallbacks?.onRefresh?.(res);
            },
            onRefreshFailure: args => {
              if (disposed) {
                stopReArmedAutoRefresh();
              } else {
                clearSessionState();
              }
              userCallbacks?.onRefreshFailure?.(args);
            },
          });

          createdInstance = instance;

          if (disposed) {
            instance.dispose();
            return;
          }

          setClientSignal(instance);
          await hydrateCurrentSession(instance);
        } finally {
          setIsLoading(false);
        }
      })()
    : Promise.resolve();

  // Prevent unhandled rejection crashes if initialization fails before a caller awaits `ready`.
  ready.catch(() => {});

  const getAccessToken = async (opts?: {
    forceRefresh?: boolean;
  }): Promise<string | null> => {
    try {
      await ready;
    } catch {
      return null;
    }
    const instance = clientSignal();
    if (disposed || !instance) {
      return null;
    }

    const myEpoch = sessionEpoch;
    try {
      const token = await instance.getAccessToken(opts);
      if (disposed) {
        return null;
      }
      if (myEpoch === sessionEpoch) {
        batch(() => {
          setUser(instance.getUser());
          applyClaimsFromToken(token);
        });
      }
      return token;
    } catch (error) {
      if (isTerminalAuthKitError(error, runtimeCtors)) {
        if (!disposed && myEpoch === sessionEpoch) {
          clearSessionState();
        }
        return null;
      }
      throw error;
    }
  };

  const syncSession = async (): Promise<void> => {
    try {
      await ready;
    } catch {
      return;
    }
    const instance = clientSignal();
    if (disposed || !instance) {
      return;
    }
    await hydrateCurrentSession(instance);
  };

  const dispose = (): void => {
    disposed = true;
    const instance = createdInstance ?? clientSignal();
    setClientSignal(null);
    if (instance) {
      instance.dispose();
    }
    clearSessionState();
    setIsLoading(false);
  };

  return {
    useAuth: () => ({
      isLoading,
      user,
      organizationId,
      role,
      getAccessToken,
    }),
    isLoading,
    user,
    organizationId,
    role,
    client: clientSignal,
    ready,
    syncSession,
    dispose,
  };
}
