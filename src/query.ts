import type { FunctionArgs, FunctionReturnType } from 'convex/server';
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
  | { skipped: true; key: 'skip' }
  | { skipped: false; args: Args; key: string };

function serializeArgsKey(args: Record<string, unknown>): string {
  try {
    return JSON.stringify(convexToJson(args as Value));
  } catch {
    return JSON.stringify(args);
  }
}

function toQueryError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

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
      const evaluated =
        typeof rawArgs === 'function'
          ? (rawArgs as Accessor<FunctionArgs<Query> | SkipToken | undefined>)()
          : rawArgs;

      if (evaluated === 'skip') {
        return { skipped: true, key: 'skip' };
      }

      const normalized = (evaluated ?? {}) as FunctionArgs<Query>;
      return {
        skipped: false,
        args: normalized,
        key: serializeArgsKey(normalized as Record<string, unknown>),
      };
    },
    undefined,
    { equals: (a, b) => a.key === b.key },
  );

  const [data, setData] = createSignal<FunctionReturnType<Query> | undefined>(
    undefined,
  );
  const [error, setError] = createSignal<Error | null>(null);
  const [status, setStatus] = createSignal<QueryLifecycleStatus>('loading');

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

    batch(() => {
      setData(() => undefined);
      setError(null);
      setStatus(spec.skipped ? 'skipped' : 'loading');
    });

    if (spec.skipped || convex.disabled) {
      return;
    }

    let deliveredSync = false;

    const unsubscribe = convex.onUpdate(
      query,
      spec.args,
      (result: FunctionReturnType<Query>) => {
        if (myGen !== generation) return;
        deliveredSync = true;
        batch(() => {
          setData(() => result);
          setError(null);
          setStatus('success');
        });
      },
      (err: Error) => {
        if (myGen !== generation) return;
        deliveredSync = true;
        batch(() => {
          setError(() => toQueryError(err));
          setStatus('error');
        });
      },
    );

    activeUnsubscribe = unsubscribe;

    if (!deliveredSync && myGen === generation) {
      try {
        const cached = unsubscribe.getCurrentValue();
        if (cached !== undefined && myGen === generation) {
          batch(() => {
            setData(() => cached);
            setError(null);
            setStatus('success');
          });
        }
      } catch (err) {
        if (myGen === generation) {
          batch(() => {
            setError(() => toQueryError(err));
            setStatus('error');
          });
        }
      }
    }
  };

  // Subscribe and seed synchronously so the very first read during component
  // setup (and skipped status during SSR) sees up-to-date cache/skip state.
  const initialSpec = resolvedSpec();
  applySpec(initialSpec);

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

  return { data, error, status };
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
