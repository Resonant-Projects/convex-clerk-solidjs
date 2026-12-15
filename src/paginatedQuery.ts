import type { ConvexClient, PaginationStatus } from 'convex/browser';
import type {
  BetterOmit,
  Expand,
  FunctionArgs,
  FunctionReturnType,
  PaginationOptions,
  PaginationResult,
} from 'convex/server';
import {
  type Accessor,
  NotReadyError,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  untrack,
} from 'solid-js';
import { useConvexClient } from './context.js';
import { errorSpecKey, serializeConvexKey, toError } from './queryShared.js';
import type { AnyQueryReference, SkipToken } from './types.js';

export type { PaginationStatus };

/**
 * Callback returned by `createPaginatedQuery` to request the next page.
 * Returns `false` if already loading, exhausted, skipped, or disposed.
 */
export type LoadMoreOfPaginatedQuery = (numItems: number) => boolean;

/**
 * Any query function reference whose args include `paginationOpts` and whose
 * return type is a `PaginationResult`.
 */
export type PaginatedQueryReference<
  Query extends AnyQueryReference = AnyQueryReference,
> =
  FunctionArgs<Query> extends { paginationOpts: PaginationOptions }
    ? FunctionReturnType<Query> extends PaginationResult<unknown>
      ? Query
      : never
    : never;

/**
 * Arguments object for a paginated query excluding `paginationOpts`.
 */
export type PaginatedQueryArgs<Query extends AnyQueryReference> = Expand<
  BetterOmit<FunctionArgs<Query>, 'paginationOpts'>
>;

/**
 * Item element type extracted from a `PaginationResult<Item>` query return type.
 */
export type PaginatedQueryItem<Query extends AnyQueryReference> =
  FunctionReturnType<Query> extends PaginationResult<infer Item>
    ? Item
    : unknown;

/**
 * Reactive arguments input accepted by `createPaginatedQuery`.
 */
export type PaginatedQueryArgsInput<Query extends AnyQueryReference> =
  | PaginatedQueryArgs<Query>
  | SkipToken
  | Accessor<PaginatedQueryArgs<Query> | SkipToken>;

/**
 * Reactive result returned by `createPaginatedQuery`.
 */
export interface PaginatedQueryResult<Item> {
  results: Accessor<Item[]>;
  status: Accessor<PaginationStatus | 'Skipped'>;
  isLoading: Accessor<boolean>;
  error: Accessor<Error | null>;
  isError: Accessor<boolean>;
  isSkipped: Accessor<boolean>;
  loadMore: LoadMoreOfPaginatedQuery;
}

/**
 * Options for `createPaginatedQuery`.
 */
export interface CreatePaginatedQueryOptions {
  /** Number of items to request in the initial page. */
  initialNumItems: number;
}

interface RawPaginatedUpdate<Item> {
  results: Item[];
  status: PaginationStatus;
  loadMore: LoadMoreOfPaginatedQuery;
}

type ResolvedPaginatedSpec<Args> =
  | { kind: 'skipped'; key: 'skip' }
  | { kind: 'pending'; key: 'pending' }
  | { kind: 'error'; error: Error; key: string }
  | {
      kind: 'ready';
      args: Args;
      initialNumItems: number;
      key: string;
    };

function stripPaginationOpts<T extends Record<string, unknown>>(args: T): T {
  if (
    typeof args !== 'object' ||
    args === null ||
    !('paginationOpts' in args)
  ) {
    return args;
  }
  const { paginationOpts: _omitted, ...rest } = args;
  return rest as T;
}

function getPaginatedUpdater(client: ConvexClient) {
  const candidate = (
    client as unknown as {
      onPaginatedUpdate_experimental?: unknown;
    }
  ).onPaginatedUpdate_experimental;
  return typeof candidate === 'function'
    ? (client.onPaginatedUpdate_experimental.bind(
        client,
      ) as ConvexClient['onPaginatedUpdate_experimental'])
    : null;
}

/**
 * Subscribe to a paginated Convex query reactively.
 *
 * Unlike React per-render hooks, `loadMore` is returned once at setup and
 * delegates to the active subscription generation while guarding calls during
 * resets, `'skip'`, or after disposal.
 *
 * @experimental Built on `ConvexClient.onPaginatedUpdate_experimental` (which
 * shares pagination state across identical `(query, args, initialNumItems)`
 * subscriptions because upstream uses `id: -1`, and whose internal page-split
 * handling may surface errors directly before `onError`).
 *
 * @param query - A Convex query taking `paginationOpts` and returning `PaginationResult<Item>`
 * @param args - Query arguments (excluding `paginationOpts`), `'skip'`, or an accessor returning either
 * @param options - Pagination configuration (`{ initialNumItems }`, or accessor)
 * @returns Reactive pagination state and a guarded `loadMore(numItems)` helper
 */
export function createPaginatedQuery<Query extends AnyQueryReference>(
  query: Query &
    (FunctionArgs<Query> extends { paginationOpts: PaginationOptions }
      ? FunctionReturnType<Query> extends PaginationResult<unknown>
        ? unknown
        : 'Query return type must be PaginationResult'
      : 'Query args must include paginationOpts: PaginationOptions'),
  args: PaginatedQueryArgsInput<Query>,
  options: CreatePaginatedQueryOptions | Accessor<CreatePaginatedQueryOptions>,
): PaginatedQueryResult<PaginatedQueryItem<Query>> {
  type Item = PaginatedQueryItem<Query>;

  interface PublishedPaginatedState {
    key: string;
    results: Item[];
    status: PaginationStatus | 'Skipped';
    error: Error | null;
  }

  const convex = useConvexClient();
  let seed: PublishedPaginatedState = {
    key: '',
    results: [],
    status: 'LoadingFirstPage',
    error: null,
  };
  let publish = (
    next:
      | PublishedPaginatedState
      | ((prev: PublishedPaginatedState) => PublishedPaginatedState),
  ) => {
    seed = typeof next === 'function' ? next(seed) : next;
  };

  let generation = 0;
  let activeUnsubscribe: (() => void) | null = null;
  let activeLoadMore: LoadMoreOfPaginatedQuery | null = null;
  let activeLoadMoreGen = -1;
  let activeLoadMoreKey: string | null = null;
  let isDisposed = false;

  const resolvedSpec = createMemo<
    ResolvedPaginatedSpec<PaginatedQueryArgs<Query>>
  >(
    () => {
      try {
        const evaluatedArgs =
          typeof args === 'function'
            ? (args as Accessor<PaginatedQueryArgs<Query> | SkipToken>)()
            : args;

        if (evaluatedArgs === 'skip') {
          return { kind: 'skipped', key: 'skip' };
        }

        const evaluatedOptions =
          typeof options === 'function' ? options() : options;

        const stripped = stripPaginationOpts(
          (evaluatedArgs ?? {}) as Record<string, unknown>,
        ) as PaginatedQueryArgs<Query>;

        const serialized = serializeConvexKey(
          stripped as Record<string, unknown>,
          {
            initialNumItems: evaluatedOptions.initialNumItems,
          },
        );
        if (!serialized.ok) {
          return {
            kind: 'error',
            error: serialized.error,
            key: errorSpecKey(serialized.error),
          };
        }

        return {
          kind: 'ready',
          args: stripped,
          initialNumItems: evaluatedOptions.initialNumItems,
          key: serialized.key,
        };
      } catch (err) {
        if (err instanceof NotReadyError)
          return { kind: 'pending', key: 'pending' };
        const error = toError(err);
        return {
          kind: 'error',
          error,
          key: errorSpecKey(error),
        };
      }
    },
    { equals: (a, b) => a.key === b.key },
  );

  const cleanupSubscription = () => {
    generation += 1;
    activeLoadMore = null;
    activeLoadMoreGen = -1;
    activeLoadMoreKey = null;
    if (activeUnsubscribe) {
      const unsub = activeUnsubscribe;
      activeUnsubscribe = null;
      unsub();
    }
  };

  const applySpec = (
    spec: ResolvedPaginatedSpec<PaginatedQueryArgs<Query>>,
  ) => {
    cleanupSubscription();
    const myGen = generation;

    if (spec.kind === 'error') {
      publish({
        key: spec.key,
        results: [],
        status: 'LoadingFirstPage',
        error: spec.error,
      });
      return;
    }

    publish({
      key: spec.key,
      results: [],
      status: spec.kind === 'skipped' ? 'Skipped' : 'LoadingFirstPage',
      error: null,
    });

    if (spec.kind !== 'ready' || convex.disabled) {
      return;
    }

    const subscribePaginated = getPaginatedUpdater(convex);
    if (!subscribePaginated) {
      publish({
        key: spec.key,
        results: [],
        status: 'LoadingFirstPage',
        error: new Error(
          'createPaginatedQuery requires convex >= 1.46.0 with onPaginatedUpdate_experimental support.',
        ),
      });
      return;
    }

    let deliveredSync = false;

    const applyUpdate = (raw: unknown) => {
      if (myGen !== generation || isDisposed) return;
      const update = raw as RawPaginatedUpdate<Item> | undefined;
      if (!update) return;
      deliveredSync = true;
      // Install loadMore before signal update flushes status so synchronous reactive
      // effects observing `CanLoadMore` can invoke `loadMore()` immediately.
      activeLoadMore = update.loadMore;
      activeLoadMoreGen = myGen;
      activeLoadMoreKey = spec.key;
      publish({
        key: spec.key,
        results: update.results,
        status: update.status,
        error: null,
      });
    };

    try {
      const unsubscribe = subscribePaginated(
        query,
        spec.args as FunctionArgs<Query>,
        { initialNumItems: spec.initialNumItems },
        raw => {
          applyUpdate(raw);
        },
        (err: Error) => {
          if (myGen !== generation || isDisposed) return;
          deliveredSync = true;
          publish(prev => ({
            ...prev,
            key: spec.key,
            error: toError(err),
          }));
        },
      );

      activeUnsubscribe = unsubscribe;

      if (!deliveredSync && myGen === generation) {
        try {
          const cached = unsubscribe.getCurrentValue();
          if (cached !== undefined) {
            applyUpdate(cached);
          }
        } catch (err) {
          if (myGen === generation && !isDisposed) {
            publish(prev => ({
              ...prev,
              key: spec.key,
              error: toError(err),
            }));
          }
        }
      }
    } catch (err) {
      if (myGen === generation && !isDisposed) {
        publish(prev => ({
          ...prev,
          key: spec.key,
          error: toError(err),
        }));
      }
    }
  };

  const initialSpec = untrack(resolvedSpec);
  untrack(() => applySpec(initialSpec));

  const [published, setPublished] = createSignal(seed);
  publish = setPublished;
  let activeKey = initialSpec.key;
  createEffect(resolvedSpec, spec => {
    if (spec.key === activeKey) return;
    activeKey = spec.key;
    applySpec(spec);
  });

  onCleanup(() => {
    isDisposed = true;
    cleanupSubscription();
  });

  // Scope reads to the active resolvedSpec key so arg/option changes hide
  // prior page data synchronously before createEffect re-subscribes.
  const currentState = createMemo<PublishedPaginatedState>(() => {
    const spec = resolvedSpec();
    if (spec.kind === 'skipped') {
      return { key: spec.key, results: [], status: 'Skipped', error: null };
    }
    if (spec.kind === 'error') {
      return {
        key: spec.key,
        results: [],
        status: 'LoadingFirstPage',
        error: spec.error,
      };
    }
    const pub = published();
    if (pub.key !== spec.key) {
      return {
        key: spec.key,
        results: [],
        status: 'LoadingFirstPage',
        error: null,
      };
    }
    return pub;
  });

  const loadMore: LoadMoreOfPaginatedQuery = numItems => {
    const activeSpec = untrack(resolvedSpec);
    if (
      isDisposed ||
      !activeLoadMore ||
      activeLoadMoreGen !== generation ||
      activeLoadMoreKey !== activeSpec.key ||
      activeSpec.kind !== 'ready'
    ) {
      return false;
    }
    try {
      return activeLoadMore(numItems);
    } catch (err) {
      publish(prev => ({ ...prev, error: toError(err) }));
      return false;
    }
  };

  const results = () => currentState().results;
  const status = () => currentState().status;
  const error = () => currentState().error;

  const isLoading = createMemo(() => {
    const state = currentState();
    return (
      state.error === null &&
      (state.status === 'LoadingFirstPage' || state.status === 'LoadingMore')
    );
  });
  const isError = createMemo(() => error() !== null);
  const isSkipped = createMemo(() => status() === 'Skipped');

  return {
    results,
    status,
    isLoading,
    error,
    isError,
    isSkipped,
    loadMore,
  };
}
