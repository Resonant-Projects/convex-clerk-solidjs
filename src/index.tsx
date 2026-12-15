// Providers
export { ConvexProvider, ConvexProviderWithAuth } from './provider.js';
export type {
  ConvexProviderProps,
  ConvexProviderWithAuthProps,
} from './provider.js';

// Control-flow components
export { Authenticated, Unauthenticated, AuthLoading } from './components.js';

// Client and auth hooks
export { useConvexClient } from './client.js';
export { useConvexAuth } from './auth.js';

// Reactive data hooks
export { createQuery, createQueryWithStatus } from './query.js';
export type {
  CreateQueryWithStatusOptions,
  QueryLifecycleStatus,
  QueryStatus,
} from './query.js';
export { createPaginatedQuery } from './paginatedQuery.js';
export type {
  CreatePaginatedQueryOptions,
  LoadMoreOfPaginatedQuery,
  PaginatedQueryArgs,
  PaginatedQueryArgsInput,
  PaginatedQueryItem,
  PaginatedQueryReference,
  PaginatedQueryResult,
  PaginationStatus,
} from './paginatedQuery.js';
export { createConnectionState } from './connection.js';
export { createMutation } from './mutation.js';
export { createAction } from './action.js';

// Types
export type {
  AnyActionReference,
  AnyMutationReference,
  AnyQueryReference,
  AuthBridgeState,
  AuthTokenFetcher,
  ConnectionState,
  ConvexAuthState,
  FunctionCallArgs,
  QueryArgsInput,
  SkipToken,
  UseAuth,
} from './types.js';

// Utilities
export { safeAuthAccess, isFunction } from './utils.js';
