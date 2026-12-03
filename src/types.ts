import type { AuthTokenFetcher, ConnectionState } from 'convex/browser';
import type {
  FunctionArgs,
  FunctionReference,
  FunctionReference_future,
  OptionalRestArgs,
} from 'convex/server';
import type { Accessor } from 'solid-js';

export type { AuthTokenFetcher, ConnectionState };

type EmptyObject = Record<string, never>;

/**
 * Sentinel value passed as query arguments to conditionally disable a query.
 */
export type SkipToken = 'skip';

/**
 * Any Convex query function reference supported by `ConvexClient`.
 */
export type AnyQueryReference =
  | FunctionReference<'query'>
  | FunctionReference_future<'query'>;

/**
 * Any Convex mutation function reference supported by `ConvexClient`.
 */
export type AnyMutationReference =
  | FunctionReference<'mutation'>
  | FunctionReference_future<'mutation'>;

/**
 * Any Convex action function reference supported by `ConvexClient`.
 */
export type AnyActionReference =
  | FunctionReference<'action'>
  | FunctionReference_future<'action'>;

/**
 * Argument specification accepted by reactive query hooks.
 * Supports static args, `'skip'`, or a reactive accessor returning either.
 * For zero-argument queries, the `args` parameter may be omitted.
 */
export type QueryArgsInput<Query extends AnyQueryReference> =
  FunctionArgs<Query> extends EmptyObject
    ? [args?: EmptyObject | SkipToken | Accessor<EmptyObject | SkipToken>]
    : [
        args:
          | FunctionArgs<Query>
          | SkipToken
          | Accessor<FunctionArgs<Query> | SkipToken>,
      ];

/**
 * Argument tuple for mutation and action callers.
 * Required only when the target Convex function declares required arguments.
 */
export type FunctionCallArgs<
  FuncRef extends AnyMutationReference | AnyActionReference,
> = OptionalRestArgs<FuncRef>;

/**
 * Reactive auth state returned by an Identity Provider adapter's `useAuth` hook
 * and consumed by `<ConvexProviderWithAuth>`.
 */
export interface AuthBridgeState {
  isLoading: Accessor<boolean>;
  isAuthenticated: Accessor<boolean>;
  fetchAccessToken: AuthTokenFetcher;
  /**
   * Optional opaque discriminator combining user and tenant identity
   * (e.g. `userId:orgId:orgRole`). Changing it forces re-authentication even
   * while `isAuthenticated()` stays true.
   */
  sessionKey?: Accessor<string | null | undefined>;
}

/**
 * Hook function passed to `<ConvexProviderWithAuth>`.
 */
export type UseAuth = () => AuthBridgeState;

/**
 * Backend Auth State exposed via `useConvexAuth()`.
 */
export interface ConvexAuthState {
  /** True while the Identity Provider or Convex backend is still verifying the token. */
  readonly isLoading: boolean;
  /** True only once the Convex deployment has confirmed authentication. */
  readonly isAuthenticated: boolean;
  /**
   * True when the Identity Provider reports signed-in, yet Convex rejected or
   * failed to verify a token (`isLoading === false && isAuthenticated === false`).
   */
  readonly isBackendRejected: boolean;
}
