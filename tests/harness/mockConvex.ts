import type {
  AuthTokenFetcher,
  ConnectionState,
  ConvexClient,
  PaginationStatus,
} from 'convex/browser';
import { getFunctionName } from 'convex/server';
import { createSignal } from 'solid-js';
import type { AuthBridgeState } from '../../src/types.js';

export interface MockQuerySubscription {
  ref: any;
  args: any;
  callback: (value: any) => void;
  onError?: (error: Error) => void;
  unsubscribed: boolean;
  emit: (value: any) => void;
  emitError: (error: Error) => void;
}

export interface MockPaginatedSubscription {
  ref: any;
  args: any;
  options: { initialNumItems: number };
  callback: (result: {
    results: any[];
    status: PaginationStatus;
    loadMore: (numItems: number) => boolean;
  }) => void;
  onError?: (error: Error) => void;
  unsubscribed: boolean;
  loadMoreCalls: number[];
  emit: (results: any[], status: PaginationStatus) => void;
  emitError: (error: Error) => void;
}

export interface MockConvexOptions {
  disabled?: boolean;
  initialConnectionState?: Partial<ConnectionState>;
  mutationImpl?: (ref: any, args: any) => Promise<any>;
  actionImpl?: (ref: any, args: any) => Promise<any>;
  queryImpl?: (ref: any, args: any) => Promise<any>;
  omitPaginatedExperimental?: boolean;
}

/**
 * Create a controllable mock `ConvexClient` harness for testing subscriptions,
 * paginated queries, auth transitions, connection state, and SSR disabled mode.
 */
export function createMockConvexClient(options: MockConvexOptions = {}) {
  const disabled = options.disabled ?? false;
  let closed = false;
  let currentConnectionState: ConnectionState = {
    hasInflightRequests: false,
    isWebSocketConnected: true,
    timeOfOldestInflightRequest: null,
    hasEverConnected: true,
    connectionCount: 1,
    connectionRetries: 0,
    inflightMutations: 0,
    inflightActions: 0,
    ...options.initialConnectionState,
  };

  const cachedValues = new Map<string, { value?: any; error?: Error }>();
  const cachedPaginated = new Map<
    string,
    { results?: any[]; status?: PaginationStatus; error?: Error }
  >();
  const connectionListeners = new Set<(state: ConnectionState) => void>();

  const calls: {
    setAuth: Array<{
      fetchToken: AuthTokenFetcher;
      onChange: (v: boolean) => void;
    }>;
    mutation: Array<{ ref: any; args: any }>;
    action: Array<{ ref: any; args: any }>;
    query: Array<{ ref: any; args: any }>;
    onUpdate: MockQuerySubscription[];
    onPaginatedUpdate: MockPaginatedSubscription[];
  } = {
    setAuth: [],
    mutation: [],
    action: [],
    query: [],
    onUpdate: [],
    onPaginatedUpdate: [],
  };

  const fallbackRefIds = new WeakMap<object, number>();
  let nextFallbackRefId = 1;
  const getRefKey = (ref: any): string => {
    try {
      return getFunctionName(ref);
    } catch {
      if (ref && typeof ref === 'object') {
        let id = fallbackRefIds.get(ref);
        if (!id) {
          id = nextFallbackRefId++;
          fallbackRefIds.set(ref, id);
        }
        return `ref#${id}`;
      }
      return String(ref);
    }
  };

  const keyFor = (ref: any, args: any) =>
    `${getRefKey(ref)}::${JSON.stringify(args, (_k, v) =>
      typeof v === 'bigint' ? `${v.toString()}n` : v,
    )}`;

  const client: Record<string, any> = {
    get disabled() {
      return disabled;
    },
    get closed() {
      return closed;
    },
    get client() {
      if (disabled) {
        throw new Error('ConvexClient is disabled');
      }
      return {};
    },
    async close() {
      closed = true;
    },
    setAuth(fetchToken: AuthTokenFetcher, onChange?: (v: boolean) => void) {
      if (disabled) return;
      calls.setAuth.push({
        fetchToken,
        onChange: onChange ?? (() => {}),
      });
    },
    mutation(ref: any, args: any) {
      if (disabled) {
        return Promise.reject(new Error('ConvexClient is disabled'));
      }
      calls.mutation.push({ ref, args });
      if (options.mutationImpl) return options.mutationImpl(ref, args);
      return Promise.resolve({ success: true });
    },
    action(ref: any, args: any) {
      if (disabled) {
        return Promise.reject(new Error('ConvexClient is disabled'));
      }
      calls.action.push({ ref, args });
      if (options.actionImpl) return options.actionImpl(ref, args);
      return Promise.resolve({ result: 'ok' });
    },
    query(ref: any, args: any) {
      if (disabled) {
        return Promise.reject(new Error('ConvexClient is disabled'));
      }
      calls.query.push({ ref, args });
      if (options.queryImpl) return options.queryImpl(ref, args);
      return Promise.resolve(undefined);
    },
    onUpdate(
      ref: any,
      args: any,
      callback: (v: any) => void,
      onError?: (e: Error) => void,
    ) {
      if (disabled) {
        const noop = () => {};
        return Object.assign(noop, {
          unsubscribe: noop,
          getCurrentValue: () => undefined,
        });
      }
      const key = keyFor(ref, args);
      const sub: MockQuerySubscription = {
        ref,
        args,
        callback,
        onError,
        unsubscribed: false,
        emit(value: any) {
          cachedValues.set(key, { value });
          callback(value);
        },
        emitError(error: Error) {
          cachedValues.set(key, { error });
          if (onError) {
            onError(error);
          } else {
            throw error;
          }
        },
      };
      calls.onUpdate.push(sub);

      const unsubFn = () => {
        sub.unsubscribed = true;
      };
      return Object.assign(unsubFn, {
        unsubscribe: unsubFn,
        getCurrentValue: () => {
          const cached = cachedValues.get(key);
          if (!cached) return undefined;
          if (cached.error) throw cached.error;
          return cached.value;
        },
      });
    },
    connectionState() {
      if (disabled) {
        throw new Error('ConvexClient is disabled');
      }
      return currentConnectionState;
    },
    subscribeToConnectionState(cb: (state: ConnectionState) => void) {
      if (disabled) return () => {};
      connectionListeners.add(cb);
      return () => {
        connectionListeners.delete(cb);
      };
    },
  };

  if (!options.omitPaginatedExperimental) {
    client.onPaginatedUpdate_experimental = (
      ref: any,
      args: any,
      pagOpts: { initialNumItems: number },
      callback: (result: any) => void,
      onError?: (e: Error) => void,
    ) => {
      if (disabled) {
        const noop = () => {};
        return Object.assign(noop, {
          unsubscribe: noop,
          getCurrentValue: () => undefined,
        });
      }
      const key = keyFor(ref, { args, pagOpts });
      const buildPaginatedPayload = (
        subRef: MockPaginatedSubscription,
        results: any[],
        status: PaginationStatus,
      ) => ({
        results,
        status,
        loadMore: (numItems: number) => {
          if (subRef.unsubscribed || status !== 'CanLoadMore') {
            return false;
          }
          subRef.loadMoreCalls.push(numItems);
          return true;
        },
      });

      const sub: MockPaginatedSubscription = {
        ref,
        args,
        options: pagOpts,
        callback,
        onError,
        unsubscribed: false,
        loadMoreCalls: [],
        emit(results: any[], status: PaginationStatus) {
          cachedPaginated.set(key, { results, status });
          callback(buildPaginatedPayload(sub, results, status));
        },
        emitError(error: Error) {
          cachedPaginated.set(key, { error });
          if (onError) {
            onError(error);
          } else {
            throw error;
          }
        },
      };
      calls.onPaginatedUpdate.push(sub);

      const unsubFn = () => {
        sub.unsubscribed = true;
      };
      return Object.assign(unsubFn, {
        unsubscribe: unsubFn,
        getCurrentValue: () => {
          const cached = cachedPaginated.get(key);
          if (!cached) return undefined;
          if (cached.error) throw cached.error;
          return buildPaginatedPayload(
            sub,
            cached.results ?? [],
            cached.status!,
          );
        },
      });
    };
  }

  return {
    client: client as unknown as ConvexClient,
    calls,
    setCachedQueryResult(ref: any, args: any, value: any) {
      cachedValues.set(keyFor(ref, args), { value });
    },
    setCachedQueryError(ref: any, args: any, error: Error) {
      cachedValues.set(keyFor(ref, args), { error });
    },
    setCachedPaginatedResult(
      ref: any,
      args: any,
      pagOpts: { initialNumItems: number },
      results: any[],
      status: PaginationStatus,
    ) {
      cachedPaginated.set(keyFor(ref, { args, pagOpts }), { results, status });
    },
    setCachedPaginatedError(
      ref: any,
      args: any,
      pagOpts: { initialNumItems: number },
      error: Error,
    ) {
      cachedPaginated.set(keyFor(ref, { args, pagOpts }), { error });
    },
    emitConnectionState(patch: Partial<ConnectionState>) {
      currentConnectionState = { ...currentConnectionState, ...patch };
      for (const listener of connectionListeners) {
        listener(currentConnectionState);
      }
    },
    get connectionSubscriberCount() {
      return connectionListeners.size;
    },
  };
}

/**
 * Create a controllable reactive AuthBridgeState for `<ConvexProviderWithAuth>` tests.
 */
export function createMockAuthBridge(initial?: {
  isLoading?: boolean;
  isAuthenticated?: boolean;
  sessionKey?: string | null | undefined;
  fetchAccessToken?: AuthTokenFetcher;
}) {
  const [isLoading, setIsLoading] = createSignal(initial?.isLoading ?? false);
  const [isAuthenticated, setIsAuthenticated] = createSignal(
    initial?.isAuthenticated ?? false,
  );
  const [sessionKey, setSessionKey] = createSignal<string | null | undefined>(
    initial?.sessionKey,
  );
  const fetchCalls: Array<{ forceRefreshToken: boolean }> = [];
  let tokenImpl: AuthTokenFetcher =
    initial?.fetchAccessToken ?? (async () => 'mock-jwt');

  const bridge: AuthBridgeState = {
    isLoading,
    isAuthenticated,
    sessionKey,
    fetchAccessToken: async opts => {
      fetchCalls.push(opts);
      return tokenImpl(opts);
    },
  };

  return {
    useAuth: () => bridge,
    setIsLoading,
    setIsAuthenticated,
    setSessionKey,
    setTokenFetcher(fn: AuthTokenFetcher) {
      tokenImpl = fn;
    },
    fetchCalls,
  };
}

/**
 * Create a controllable router adapter for decoupled route-guard tests.
 */
export function createMockRouterAdapter(
  initialPathname = '/admin',
  initialSearch = '?tab=1',
) {
  const [pathname, setPathname] = createSignal(initialPathname);
  const [search, setSearch] = createSignal(initialSearch);
  const navigations: string[] = [];

  return {
    adapter: {
      navigate(to: string) {
        navigations.push(to);
      },
      getCurrentPath() {
        return pathname() + search();
      },
      getSearch() {
        return search();
      },
    },
    navigations,
    setLocation(nextPathname: string, nextSearch = '') {
      setPathname(nextPathname);
      setSearch(nextSearch);
    },
  };
}
