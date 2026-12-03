import type {
  JWTPayload,
  OnRefreshResponse,
  User,
  createClient,
  getClaims,
} from '@workos-inc/authkit-js';
import type { Accessor } from 'solid-js';

/**
 * Minimal user shape expected by `ConvexProviderWithAuthKit`.
 */
export interface WorkOSUser {
  id: string;
  email?: string | null;
}

/**
 * Structural reactive WorkOS AuthKit session contract accepted by
 * `<ConvexProviderWithAuthKit>`. Accepts raw values or SolidJS accessors.
 */
export interface WorkOSAuth {
  isLoading: boolean | Accessor<boolean>;
  user: WorkOSUser | null | undefined | Accessor<WorkOSUser | null | undefined>;
  organizationId?:
    | string
    | null
    | undefined
    | Accessor<string | null | undefined>;
  role?: string | null | undefined | Accessor<string | null | undefined>;
  getAccessToken: (options?: {
    forceRefresh?: boolean;
  }) => Promise<string | null>;
}

/**
 * Hook function returning `WorkOSAuth` for `<ConvexProviderWithAuthKit>`.
 */
export type UseWorkOSAuth = () => WorkOSAuth;

export type WorkOSCreateClientFn = typeof createClient;
export type WorkOSGetClaimsFn = typeof getClaims;
export type WorkOSClient = Awaited<ReturnType<WorkOSCreateClientFn>>;
export type WorkOSCreateClientOptions = NonNullable<
  Parameters<WorkOSCreateClientFn>[1]
>;

/**
 * Options for `createWorkOSAuthKitAdapter`.
 */
export interface CreateWorkOSAuthKitAdapterOptions {
  /** WorkOS AuthKit Client ID. */
  clientId: string;
  /** Options forwarded to `@workos-inc/authkit-js`'s `createClient()`. */
  clientOptions?: WorkOSCreateClientOptions;
  /** Optional custom `createClient` implementation (useful for testing). */
  createClientFn?: WorkOSCreateClientFn;
  /** Optional custom JWT claims parser (defaults to `getClaims` from authkit-js). */
  getClaimsFn?: WorkOSGetClaimsFn;
}

/**
 * SolidJS reactive adapter wrapping an `@workos-inc/authkit-js` client.
 */
export interface WorkOSAuthKitAdapter {
  /** Hook reference suitable for `<ConvexProviderWithAuthKit useAuth={adapter.useAuth}>`. */
  useAuth: UseWorkOSAuth;
  /** True while AuthKit client initialization is in progress. */
  isLoading: Accessor<boolean>;
  /** Current authenticated WorkOS user, or `null`. */
  user: Accessor<User | null>;
  /** Current organization ID derived from refresh/redirect/JWT claims. */
  organizationId: Accessor<string | undefined>;
  /** Current role derived from JWT claims. */
  role: Accessor<string | undefined>;
  /** Accessor returning the initialized AuthKit `Client`, or `null` during SSR/before ready/after dispose. */
  client: Accessor<WorkOSClient | null>;
  /** Resolves once client initialization completes (or immediately on SSR). */
  ready: Promise<void>;
  /** Synchronize reactive signals after imperative calls like `switchToOrganization` or `signOut`. */
  syncSession: () => Promise<void>;
  /** Dispose the underlying AuthKit client and clear reactive session state. */
  dispose: () => void;
}

export type { JWTPayload, OnRefreshResponse, User };
