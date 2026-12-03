import type { ConvexClient, PaginationStatus } from 'convex/browser';
import type {
  BetterOmit,
  Expand,
  FunctionArgs,
  FunctionReturnType,
  PaginationOptions,
  PaginationResult,
} from 'convex/server';
import { type Value, convexToJson } from 'convex/values';
import {
  type Accessor,
  batch,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
} from 'solid-js';
import { useConvexClient } from './context.js';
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
  | { skipped: true; key: 'skip' }
  | {
      skipped: false;
      args: Args;
      initialNumItems: number;
      key: string;
    };

function serializePaginatedKey(
  args: Record<string, unknown>,
  initialNumItems: number,
): string {
  try {
    return JSON.stringify({
      args: convexToJson(args as Value),
      initialNumItems,
    });
  } catch {
    return JSON.stringify({ args, initialNumItems });
  }
}

function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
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

  const convex = useConvexClient();
  const [results, setResults] = createSignal<Item[]>([]);
  const [status, setStatus] = createSignal<PaginationStatus | 'Skipped'>(
    'LoadingFirstPage',
  );
  const [error, setError] = createSignal<Error | null>(null);

  let generation = 0;
  let activeLoadMore: LoadMoreOfPaginatedQuery | null = null;
  let activeLoadMoreGen = -1;
  let isDisposed = false;

  const resolvedSpec = createMemo<
    ResolvedPaginatedSpec<PaginatedQueryArgs<Query>>,
    ResolvedPaginatedSpec<PaginatedQueryArgs<Query>> | undefined
  >(
    () => {
      const evaluatedArgs =
        typeof args === 'function'
          ? (args as Accessor<PaginatedQueryArgs<Query> | SkipToken>)()
          : args;
      const evaluatedOptions =
        typeof options === 'function' ? options() : options;

      if (evaluatedArgs === 'skip') {
        return { skipped: true, key: 'skip' };
      }

      const normalized = (evaluatedArgs ?? {}) as PaginatedQueryArgs<Query>;
      return {
        skipped: false,
        args: normalized,
        initialNumItems: evaluatedOptions.initialNumItems,
        key: serializePaginatedKey(
          normalized as Record<string, unknown>,
          evaluatedOptions.initialNumItems,
        ),
      };
    },
    undefined,
    { equals: (a, b) => a.key === b.key },
  );

  createEffect(() => {
    const spec = resolvedSpec();
    const myGen = ++generation;

    activeLoadMore = null;
    activeLoadMoreGen = -1;
    setResults(() => []);
    setError(null);

    if (spec.skipped) {
      setStatus('Skipped');
      return;
    }

    setStatus('LoadingFirstPage');

    if (convex.disabled) {
      return;
    }

    const subscribePaginated = getPaginatedUpdater(convex);
    if (!subscribePaginated) {
      setError(
        new Error(
          'createPaginatedQuery requires convex >= 1.46.0 with onPaginatedUpdate_experimental support.',
        ),
      );
      return;
    }

    let deliveredSync = false;

    const applyUpdate = (raw: unknown) => {
      if (myGen !== generation || isDisposed) return;
      const update = raw as RawPaginatedUpdate<Item> | undefined;
      if (!update) return;
      deliveredSync = true;
      batch(() => {
        setResults(() => update.results);
        setStatus(update.status);
        setError(null);
      });
      activeLoadMore = update.loadMore;
      activeLoadMoreGen = myGen;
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
          setError(() => toError(err));
        },
      );

      if (!deliveredSync) {
        try {
          const cached = unsubscribe.getCurrentValue();
          if (cached !== undefined) {
            applyUpdate(cached);
          }
        } catch (err) {
          if (myGen === generation && !isDisposed) {
            setError(() => toError(err));
          }
        }
      }

      onCleanup(() => {
        generation += 1;
        activeLoadMore = null;
        activeLoadMoreGen = -1;
        unsubscribe();
      });
    } catch (err) {
      if (myGen === generation && !isDisposed) {
        setError(() => toError(err));
      }
    }
  });

  onCleanup(() => {
    isDisposed = true;
    generation += 1;
    activeLoadMore = null;
    activeLoadMoreGen = -1;
  });

  const loadMore: LoadMoreOfPaginatedQuery = numItems => {
    if (isDisposed || !activeLoadMore || activeLoadMoreGen !== generation) {
      return false;
    }
    try {
      return activeLoadMore(numItems);
    } catch (err) {
      setError(() => toError(err));
      return false;
    }
  };

  const isLoading = createMemo(() => {
    const current = status();
    return (
      error() === null &&
      (current === 'LoadingFirstPage' || current === 'LoadingMore')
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
