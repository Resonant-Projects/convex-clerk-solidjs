import type { FunctionArgs, FunctionReturnType } from 'convex/server';
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  untrack,
} from 'solid-js';
import { useConvexClient } from './context.js';
import { errorSpecKey, serializeConvexKey, toError } from './queryShared.js';
import type { AnyQueryReference, QueryArgsInput, SkipToken } from './types.js';

/**
 * Lifecycle status of a reactive query subscription.
 */
export type QueryLifecycleStatus = 'loading' | 'success' | 'error' | 'skipped';

/**
 * Result type for `createQueryWithStatus` — provides data, error, and
 * non-throwing lifecycle status accessors.
 */
export interface QueryStatus<T> {
  data: Accessor<T | undefined>;
  error: Accessor<Error | null>;
  isLoading: Accessor<boolean>;
  isError: Accessor<boolean>;
  isSkipped: Accessor<boolean>;
  status: Accessor<QueryLifecycleStatus>;
}

type ResolvedQuerySpec<Args> =
  | { kind: 'skipped'; key: 'skip' }
  | { kind: 'error'; error: Error; key: string }
  | { kind: 'ready'; args: Args; key: string };

function createQuerySubscription<Query extends AnyQueryReference>(
  query: Query,
  ...args: QueryArgsInput<Query>
) {
  const convex = useConvexClient();
  const rawArgs = args[0];

  const resolvedSpec = createMemo<
    ResolvedQuerySpec<FunctionArgs<Query>>,
    ResolvedQuerySpec<FunctionArgs<Query>> | undefined
  >(
    () => {
      try {
        const evaluated =
          typeof rawArgs === 'function'
            ? (
                rawArgs as Accessor<FunctionArgs<Query> | SkipToken | undefined>
              )()
            : rawArgs;

        if (evaluated === 'skip') {
          return { kind: 'skipped', key: 'skip' };
        }

        const normalized = (evaluated ?? {}) as FunctionArgs<Query>;
        const serialized = serializeConvexKey(
          normalized as Record<string, unknown>,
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
          args: normalized,
          key: serialized.key,
        };
      } catch (err) {
        const error = toError(err);
        return {
          kind: 'error',
          error,
          key: errorSpecKey(error),
        };
      }
    },
    undefined,
    { equals: (a, b) => a.key === b.key },
  );

  interface PublishedQueryState<T> {
    key: string;
    data: T | undefined;
    error: Error | null;
    status: QueryLifecycleStatus;
  }

  const [published, setPublished] = createSignal<
    PublishedQueryState<FunctionReturnType<Query>>
  >({
    key: '',
    data: undefined,
    error: null,
    status: 'loading',
  });

  let generation = 0;
  let activeUnsubscribe: (() => void) | null = null;

  const cleanupSubscription = () => {
    generation += 1;
    if (activeUnsubscribe) {
      const unsub = activeUnsubscribe;
      activeUnsubscribe = null;
      unsub();
    }
  };

  const applySpec = (spec: ResolvedQuerySpec<FunctionArgs<Query>>) => {
    cleanupSubscription();
    const myGen = generation;

    if (spec.kind === 'error') {
      setPublished({
        key: spec.key,
        data: undefined,
        error: spec.error,
        status: 'error',
      });
      return;
    }

    setPublished({
      key: spec.key,
      data: undefined,
      error: null,
      status: spec.kind === 'skipped' ? 'skipped' : 'loading',
    });

    // Intentional SSR behavior: disabled clients remain in 'loading' (or 'skipped'
    // for explicit skip) rather than transitioning to error, matching onUpdate's no-op.
    if (spec.kind === 'skipped' || convex.disabled) {
      return;
    }

    let deliveredSync = false;

    try {
      const unsubscribe = convex.onUpdate(
        query,
        spec.args,
        (result: FunctionReturnType<Query>) => {
          if (myGen !== generation) return;
          deliveredSync = true;
          setPublished({
            key: spec.key,
            data: result,
            error: null,
            status: 'success',
          });
        },
        (err: Error) => {
          if (myGen !== generation) return;
          deliveredSync = true;
          setPublished(prev => ({
            key: spec.key,
            data: prev.key === spec.key ? prev.data : undefined,
            error: toError(err),
            status: 'error',
          }));
        },
      );

      activeUnsubscribe = unsubscribe;

      if (!deliveredSync && myGen === generation) {
        const cached = unsubscribe.getCurrentValue();
        if (cached !== undefined && myGen === generation) {
          setPublished({
            key: spec.key,
            data: cached,
            error: null,
            status: 'success',
          });
        }
      }
    } catch (err) {
      if (myGen === generation) {
        setPublished(prev => ({
          key: spec.key,
          data: prev.key === spec.key ? prev.data : undefined,
          error: toError(err),
          status: 'error',
        }));
      }
    }
  };

  // Subscribe and seed synchronously so the very first read during component
  // setup (and skipped status during SSR) sees up-to-date cache/skip state,
  // without subscribing any enclosing JSX/memo scope to future arg changes.
  const initialSpec = untrack(resolvedSpec);
  untrack(() => applySpec(initialSpec));

  createEffect((prevKey: string) => {
    const spec = resolvedSpec();
    if (spec.key === prevKey) {
      return spec.key;
    }
    applySpec(spec);
    return spec.key;
  }, initialSpec.key);

  onCleanup(() => {
    cleanupSubscription();
  });

  // Scope reads to the active resolvedSpec key so consumers switching args
  // never observe the prior spec's data/status before createEffect resets it.
  const currentState = createMemo<
    PublishedQueryState<FunctionReturnType<Query>>
  >(() => {
    const spec = resolvedSpec();
    if (spec.kind === 'skipped') {
      return { key: spec.key, data: undefined, error: null, status: 'skipped' };
    }
    if (spec.kind === 'error') {
      return {
        key: spec.key,
        data: undefined,
        error: spec.error,
        status: 'error',
      };
    }
    const pub = published();
    if (pub.key !== spec.key) {
      return { key: spec.key, data: undefined, error: null, status: 'loading' };
    }
    return pub;
  });

  return {
    data: () => currentState().data,
    error: () => currentState().error,
    status: () => currentState().status,
  };
}

/**
 * Create a reactive SolidJS accessor subscribed to a Convex query.
 * Automatically re-subscribes when reactive args change, stays idle when
 * given `'skip'`, seeds synchronously from cached results on first read, and
 * throws query errors on read so `<ErrorBoundary>` can handle them.
 *
 * @param query - A Convex query function reference
 * @param args - Arguments object, `'skip'`, or a reactive accessor returning either
 * @returns An accessor returning the query result, or `undefined` while loading or skipped
 */
export function createQuery<Query extends AnyQueryReference>(
  query: Query,
  ...args: QueryArgsInput<Query>
): Accessor<FunctionReturnType<Query> | undefined> {
  const state = createQuerySubscription(query, ...args);

  return () => {
    const err = state.error();
    if (err) {
      throw err;
    }
    return state.data();
  };
}

/**
 * Create a reactive SolidJS query with non-throwing status tracking.
 * Distinguishes `'loading'`, `'success'`, `'error'`, and `'skipped'` states.
 *
 * @param query - A Convex query function reference
 * @param args - Arguments object, `'skip'`, or a reactive accessor returning either
 * @returns Reactive `QueryStatus` accessors (`data`, `error`, `isLoading`, `isError`, `isSkipped`, `status`)
 */
export function createQueryWithStatus<Query extends AnyQueryReference>(
  query: Query,
  ...args: QueryArgsInput<Query>
): QueryStatus<FunctionReturnType<Query>> {
  const state = createQuerySubscription(query, ...args);
  const isLoading = createMemo(() => state.status() === 'loading');
  const isError = createMemo(() => state.status() === 'error');
  const isSkipped = createMemo(() => state.status() === 'skipped');

  return {
    data: state.data,
    error: state.error,
    isLoading,
    isError,
    isSkipped,
    status: state.status,
  };
}
