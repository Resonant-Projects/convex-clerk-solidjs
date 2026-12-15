import type { ConvexClient } from 'convex/browser';
import type { FunctionArgs, FunctionReturnType } from 'convex/server';
import {
  type Accessor,
  NotReadyError,
  createEffect,
  createMemo,
  createSignal,
  from,
  onCleanup,
  untrack,
} from 'solid-js';
import { useConvexClient } from './context.js';
import { errorSpecKey, serializeConvexKey, toError } from './queryShared.js';
import type { AnyQueryReference, QueryArgsInput, SkipToken } from './types.js';

/** Lifecycle status of a reactive query subscription. */
export type QueryLifecycleStatus = 'loading' | 'success' | 'error' | 'skipped';

/** Reactive query state for views that render their own loading and error UI. */
export interface QueryStatus<T> {
  data: Accessor<T | undefined>;
  error: Accessor<Error | null>;
  isLoading: Accessor<boolean>;
  isError: Accessor<boolean>;
  isSkipped: Accessor<boolean>;
  status: Accessor<QueryLifecycleStatus>;
}

export interface CreateQueryWithStatusOptions {
  /** Request a one-shot initial result if the watch has not published a value or error. */
  initialQuery?: boolean;
}

type QuerySpec<Args> =
  | { kind: 'skipped'; key: 'skip' }
  | { kind: 'error'; error: Error; key: string }
  | { kind: 'ready'; args: Args; key: string };

type QueryUpdate<T> =
  | { kind: 'data'; value: T }
  | { kind: 'error'; error: Error };

function createQuerySpec<Query extends AnyQueryReference>(
  rawArgs: QueryArgsInput<Query>[0],
  skipWhileResolving = false,
) {
  return createMemo<QuerySpec<FunctionArgs<Query>>>(
    () => {
      try {
        const evaluated =
          typeof rawArgs === 'function'
            ? (
                rawArgs as Accessor<FunctionArgs<Query> | SkipToken | undefined>
              )()
            : rawArgs;
        if (evaluated === 'skip') return { kind: 'skipped', key: 'skip' };

        const args = (evaluated ?? {}) as FunctionArgs<Query>;
        const serialized = serializeConvexKey(args);
        return serialized.ok
          ? { kind: 'ready', args, key: serialized.key }
          : {
              kind: 'error',
              error: serialized.error,
              key: errorSpecKey(serialized.error),
            };
      } catch (cause) {
        if (cause instanceof NotReadyError) {
          if (!skipWhileResolving) throw cause;
          return { kind: 'skipped', key: 'skip' };
        }
        const error = toError(cause);
        return { kind: 'error', error, key: errorSpecKey(error) };
      }
    },
    { equals: (a, b) => a.key === b.key },
  );
}

function subscribeQuery<Query extends AnyQueryReference>(
  convex: ConvexClient,
  query: Query,
  args: FunctionArgs<Query>,
  publish: (update: QueryUpdate<FunctionReturnType<Query>>) => void,
  initialQuery = false,
) {
  let active = true;
  let receivedWatchUpdate = false;
  let unsubscribe: (() => void) | undefined;

  const publishWatchUpdate = (
    update: QueryUpdate<FunctionReturnType<Query>>,
  ) => {
    if (!active) return;
    receivedWatchUpdate = true;
    publish(update);
  };

  try {
    const subscription = convex.onUpdate(
      query,
      args,
      value => publishWatchUpdate({ kind: 'data', value }),
      error => publishWatchUpdate({ kind: 'error', error: toError(error) }),
    );
    unsubscribe = subscription;
    if (!receivedWatchUpdate) {
      const cached = subscription.getCurrentValue();
      if (cached !== undefined)
        publishWatchUpdate({ kind: 'data', value: cached });
    }
  } catch (error) {
    publishWatchUpdate({ kind: 'error', error: toError(error) });
  }

  if (initialQuery && !receivedWatchUpdate) {
    const publishInitial = (update: QueryUpdate<FunctionReturnType<Query>>) => {
      if (active && !receivedWatchUpdate) publish(update);
    };
    try {
      void convex.query(query, args).then(
        value => publishInitial({ kind: 'data', value }),
        error => publishInitial({ kind: 'error', error: toError(error) }),
      );
    } catch (error) {
      publishInitial({ kind: 'error', error: toError(error) });
    }
  }

  return () => {
    active = false;
    unsubscribe?.();
  };
}

/**
 * Subscribe to a Convex query through Solid's native async graph.
 * Read the result under `<Loading>` and `<Errored>`. A skipped query and a
 * disabled client return `undefined` immediately without requesting data.
 */
export function createQuery<Query extends AnyQueryReference>(
  query: Query,
  ...args: QueryArgsInput<Query>
): Accessor<FunctionReturnType<Query> | undefined> {
  const convex = useConvexClient();
  const spec = createQuerySpec<Query>(args[0]);
  const result = createMemo<QueryUpdate<FunctionReturnType<Query>> | undefined>(
    () => {
      const current = spec();
      if (current.kind === 'error') return current;
      if (current.kind === 'skipped' || convex.disabled) return undefined;
      return from<QueryUpdate<FunctionReturnType<Query>>>(next =>
        subscribeQuery(convex, query, current.args, next),
      );
    },
  );

  return () => {
    const update = result();
    if (update?.kind === 'error') throw update.error;
    return update?.value;
  };
}

interface QueryState<T> {
  spec: QuerySpec<unknown>;
  data: T | undefined;
  error: Error | null;
  status: QueryLifecycleStatus;
}

function initialState<T>(spec: QuerySpec<unknown>): QueryState<T> {
  return {
    spec,
    data: undefined,
    error: spec.kind === 'error' ? spec.error : null,
    status: spec.kind === 'ready' ? 'loading' : spec.kind,
  };
}

/** Subscribe without suspending or throwing. */
export function createQueryWithStatus<Query extends AnyQueryReference>(
  query: Query,
  ...[args, options]: [
    ...QueryArgsInput<Query>,
    options?: CreateQueryWithStatusOptions,
  ]
): QueryStatus<FunctionReturnType<Query>> {
  type Data = FunctionReturnType<Query>;
  const convex = useConvexClient();
  const spec = createQuerySpec<Query>(args, true);
  const initialQuery = options?.initialQuery;

  const subscribe = (
    current: QuerySpec<FunctionArgs<Query>>,
    publish: (state: QueryState<Data>) => void,
  ) => {
    if (current.kind !== 'ready' || convex.disabled) return;
    let state = initialState<Data>(current);
    return subscribeQuery(
      convex,
      query,
      current.args,
      update => {
        state =
          update.kind === 'data'
            ? { ...state, data: update.value, error: null, status: 'success' }
            : { ...state, error: update.error, status: 'error' };
        publish(state);
      },
      initialQuery,
    );
  };

  const initialSpec = untrack(spec);
  let seed = initialState<Data>(initialSpec);
  let publish = (state: QueryState<Data>) => {
    seed = state;
  };
  let unsubscribe = untrack(() =>
    subscribe(initialSpec, state => publish(state)),
  );
  const [published, setPublished] = createSignal(seed);
  publish = setPublished;

  let activeSpec = initialSpec;
  createEffect(spec, current => {
    if (current === activeSpec) return;
    activeSpec = current;
    unsubscribe?.();
    unsubscribe = subscribe(current, setPublished);
  });
  onCleanup(() => unsubscribe?.());

  const state = createMemo(() => {
    const current = spec();
    const latest = published();
    return latest.spec === current ? latest : initialState<Data>(current);
  });

  return {
    data: () => state().data,
    error: () => state().error,
    status: () => state().status,
    isLoading: () => state().status === 'loading',
    isError: () => state().status === 'error',
    isSkipped: () => state().status === 'skipped',
  };
}
