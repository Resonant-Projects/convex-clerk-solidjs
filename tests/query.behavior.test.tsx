import { flush as flushSignals } from 'solid-js';
import { mount } from './harness/mount.js';
import { describe, expect, test } from 'bun:test';
import type {
  FunctionReference,
  FunctionReference_future,
} from 'convex/server';
import { ConvexError } from 'convex/values';
import {
  Errored,
  Loading,
  NotReadyError,
  createRoot,
  createSignal,
} from 'solid-js';
import { ConvexProvider } from '../src/provider.js';
import { createQuery, createQueryWithStatus } from '../src/query.js';
import { createMockConvexClient } from './helpers.js';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

type GetItemQuery = FunctionReference<
  'query',
  'public',
  { id: string },
  string | null
>;
type FutureListQuery = FunctionReference_future<
  'query',
  'public',
  Record<string, never>,
  string[]
>;

const getItemRef = { _type: 'query' } as unknown as GetItemQuery;
const futureListRef = { _type: 'query' } as unknown as FutureListQuery;

describe('createQuery & createQueryWithStatus reactive behavior', () => {
  test('tracks reactive args, suspends pending results, disposes old sub, and deduplicates equal args', async () => {
    const { client, calls } = createMockConvexClient();
    const [itemId, setItemId] = createSignal('a');
    const [unrelated, setUnrelated] = createSignal(0);

    let data!: () => string | null | undefined;
    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={client}>
          {(() => {
            data = createQuery(getItemRef, () => {
              // Re-run memo with a fresh-but-equal object when unrelated changes.
              unrelated();
              return { id: itemId() };
            });
            return null;
          })()}
        </ConvexProvider>
      ));
      return dispose;
    });

    expect(calls.onUpdate).toHaveLength(1);
    expect(calls.onUpdate[0]!.args).toEqual({ id: 'a' });
    expect(data).toThrow(NotReadyError);

    calls.onUpdate[0]!.emit('Item A');
    await flush();
    expect(data()).toBe('Item A');

    // Fresh object with identical serialized Convex value must NOT resubscribe or reset!
    setUnrelated(1);
    await flush();
    expect(calls.onUpdate).toHaveLength(1);
    expect(data()).toBe('Item A');

    // Changing the reactive arg replaces the subscription.
    setItemId('b');
    await flush();
    expect(calls.onUpdate[0]!.unsubscribed).toBe(true);
    expect(calls.onUpdate).toHaveLength(2);
    expect(calls.onUpdate[1]!.args).toEqual({ id: 'b' });
    expect(data()).toBe('Item A');

    // Late emission from disposed subscription 'a' must be ignored!
    calls.onUpdate[0]!.emit('Stale A');
    flushSignals();
    expect(data()).toBe('Item A');

    calls.onUpdate[1]!.emit('Item B');
    await flush();
    expect(data()).toBe('Item B');

    dispose();
    expect(calls.onUpdate[1]!.unsubscribed).toBe(true);
  });

  test('supports "skip" sentinel as idle (isLoading === false, isSkipped === true) without calling onUpdate or convex.query', async () => {
    const { client, calls } = createMockConvexClient();
    const [id, setId] = createSignal<string | null>(null);
    let statusObj!: ReturnType<typeof createQueryWithStatus<GetItemQuery>>;
    let plainData!: () => string | null | undefined;

    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={client}>
          {(() => {
            statusObj = createQueryWithStatus(getItemRef, () =>
              id() ? { id: id()! } : 'skip',
            );
            plainData = createQuery(getItemRef, () =>
              id() ? { id: id()! } : 'skip',
            );
            return null;
          })()}
        </ConvexProvider>
      ));
      return dispose;
    });

    expect(calls.onUpdate).toHaveLength(0);
    expect(calls.query).toHaveLength(0);
    expect(plainData()).toBeUndefined();
    expect(statusObj.status()).toBe('skipped');
    expect(statusObj.isSkipped()).toBe(true);
    expect(statusObj.isLoading()).toBe(false);
    expect(statusObj.isError()).toBe(false);
    expect(statusObj.data()).toBeUndefined();
    expect(statusObj.error()).toBeNull();

    setId('x');
    await flush();
    expect(calls.onUpdate).toHaveLength(2);
    expect(statusObj.status()).toBe('loading');
    expect(statusObj.isLoading()).toBe(true);

    // Null query result marks status as 'success' rather than loading!
    calls.onUpdate[0]!.emit(null);
    flushSignals();
    calls.onUpdate[1]!.emit(null);
    flushSignals();
    expect(statusObj.data()).toBeNull();
    expect(statusObj.status()).toBe('success');
    expect(statusObj.isLoading()).toBe(false);

    // Returning to 'skip' unsubscribes and resets data & error.
    setId(null);
    await flush();
    expect(calls.onUpdate[0]!.unsubscribed).toBe(true);
    expect(statusObj.status()).toBe('skipped');
    expect(statusObj.data()).toBeUndefined();

    expect(calls.query).toHaveLength(0);

    dispose();
  });

  test('exposes cached results, cached errors, and skipped status on the very first synchronous read (including SSR disabled client)', () => {
    const cachedHarness = createMockConvexClient();
    cachedHarness.setCachedQueryResult(futureListRef, {}, ['cached-row']);

    let firstReadData: string[] | undefined;
    const dispose1 = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={cachedHarness.client}>
          {(() => {
            const list = createQuery(futureListRef);
            // Read immediately during synchronous setup (before createRoot returns).
            firstReadData = list();
            return null;
          })()}
        </ConvexProvider>
      ));
      return dispose;
    });
    expect(firstReadData).toEqual(['cached-row']);
    // Subscribed once synchronously during setup (no duplicate effect subscription).
    expect(cachedHarness.calls.onUpdate).toHaveLength(1);
    dispose1();

    const errorHarness = createMockConvexClient();
    const cachedErr = new ConvexError({ code: 'NOT_FOUND' });
    errorHarness.setCachedQueryError(getItemRef, { id: 'missing' }, cachedErr);

    let firstReadStatus!: string;
    let firstReadIsError = false;
    let firstReadError!: Error | null;
    let firstReadThrows = false;
    const dispose2 = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={errorHarness.client}>
          {(() => {
            const status = createQueryWithStatus(getItemRef, { id: 'missing' });
            firstReadStatus = status.status();
            firstReadIsError = status.isError();
            firstReadError = status.error();
            const q = createQuery(getItemRef, { id: 'missing' });
            try {
              q();
            } catch (err) {
              firstReadThrows = err === cachedErr;
            }
            return null;
          })()}
        </ConvexProvider>
      ));
      return dispose;
    });
    expect(firstReadStatus).toBe('error');
    expect(firstReadIsError).toBe(true);
    expect(firstReadError).toBe(cachedErr);
    expect(firstReadThrows).toBe(true);
    dispose2();

    // Skipped status must also be immediate even on an SSR disabled client.
    const ssrHarness = createMockConvexClient({ disabled: true });
    let ssrStatus!: string;
    let ssrSkipped = false;
    let ssrLoading = true;
    const dispose3 = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={ssrHarness.client}>
          {(() => {
            const status = createQueryWithStatus(getItemRef, 'skip');
            ssrStatus = status.status();
            ssrSkipped = status.isSkipped();
            ssrLoading = status.isLoading();
            return null;
          })()}
        </ConvexProvider>
      ));
      return dispose;
    });
    expect(ssrStatus).toBe('skipped');
    expect(ssrSkipped).toBe(true);
    expect(ssrLoading).toBe(false);
    dispose3();
  });

  test('createQuery preserves ConvexError and throws on read for Errored', async () => {
    const { client, calls } = createMockConvexClient();
    const caught: unknown[] = [];

    const FailingChild = () => {
      const value = createQuery(getItemRef, { id: 'err' });
      return <>{value()}</>;
    };

    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={client}>
          <Errored
            fallback={err => {
              caught.push(err());
              return null;
            }}
          >
            <Loading fallback={null}>
              <FailingChild />
            </Loading>
          </Errored>
        </ConvexProvider>
      ));
      return dispose;
    });

    const convexErr = new ConvexError({ message: 'Forbidden' });
    calls.onUpdate[0]!.emitError(convexErr);
    await flush();

    expect(caught).toEqual([convexErr]);
    expect(caught[0]).toBeInstanceOf(ConvexError);
    dispose();
  });

  test('createQueryWithStatus and createQuery surface argument serialization errors and recover on valid args', async () => {
    const { client, calls } = createMockConvexClient();
    type BigIntQuery = FunctionReference<
      'query',
      'public',
      { id: bigint },
      string
    >;
    const bigIntRef = { _type: 'query' } as unknown as BigIntQuery;

    const [argValue, setArgValue] = createSignal<{ id: bigint }>({
      id: 2n ** 64n,
    });

    let status!: ReturnType<typeof createQueryWithStatus<BigIntQuery>>;
    let plainQuery!: ReturnType<typeof createQuery<BigIntQuery>>;

    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={client}>
          {(() => {
            status = createQueryWithStatus(bigIntRef, argValue);
            plainQuery = createQuery(bigIntRef, argValue);
            return null;
          })()}
        </ConvexProvider>
      ));
      return dispose;
    });

    // Starts in error state without throwing during setup or opening a broken subscription.
    expect(status.status()).toBe('error');
    expect(status.isError()).toBe(true);
    expect(status.error()).toBeInstanceOf(Error);
    expect(calls.onUpdate).toHaveLength(0);
    expect(() => plainQuery()).toThrow(/64-bit signed integer/i);

    // Recovers when args become valid.
    setArgValue({ id: 42n });
    await flush();
    expect(status.status()).toBe('loading');
    expect(status.isError()).toBe(false);
    expect(status.error()).toBeNull();
    expect(calls.onUpdate).toHaveLength(2);

    calls.onUpdate[0]!.emit('ok-plain');
    calls.onUpdate[1]!.emit('ok-status');
    await flush();
    expect(status.status()).toBe('success');
    expect(status.data()).toBe('ok-status');
    expect(plainQuery()).toBe('ok-plain');

    // Transitions back to error cleanly when args become invalid again, unsubscribing prior subs.
    setArgValue({ id: -(2n ** 64n) });
    await flush();
    expect(calls.onUpdate[0]!.unsubscribed).toBe(true);
    expect(calls.onUpdate[1]!.unsubscribed).toBe(true);
    expect(status.status()).toBe('error');
    expect(status.isError()).toBe(true);
    expect(status.data()).toBeUndefined();
    expect(() => plainQuery()).toThrow(/64-bit signed integer/i);

    dispose();
  });

  test('createQueryWithStatus surfaces synchronous onUpdate throws as error state', () => {
    const { client } = createMockConvexClient();
    (client as unknown as { onUpdate: () => never }).onUpdate = () => {
      throw new Error('sync subscription boom');
    };

    let status!: ReturnType<typeof createQueryWithStatus<GetItemQuery>>;
    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={client}>
          {(() => {
            status = createQueryWithStatus(getItemRef, { id: '1' });
            return null;
          })()}
        </ConvexProvider>
      ));
      return dispose;
    });

    expect(status.status()).toBe('error');
    expect(status.isError()).toBe(true);
    expect(status.error()?.message).toBe('sync subscription boom');

    dispose();
  });

  test('dependent createQueryWithStatus catches throwing upstream createQuery errors and recovers', async () => {
    const { client, calls } = createMockConvexClient();
    const { makeFunctionReference } = await import('convex/server');
    const userRef = makeFunctionReference<'query'>('users:current') as any;
    const postsRef = makeFunctionReference<
      'query',
      { userId: string },
      string[]
    >('posts:byUser') as any;

    let postsStatus!: ReturnType<typeof createQueryWithStatus<typeof postsRef>>;
    const boundaryErrors: unknown[] = [];

    const Reader = () => {
      const user = createQuery(userRef);
      postsStatus = createQueryWithStatus(postsRef, () => {
        const u = user() as { id: string } | undefined;
        return u ? { userId: u.id } : 'skip';
      });
      return null;
    };

    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={client}>
          <Errored
            fallback={err => {
              boundaryErrors.push(err());
              return null;
            }}
          >
            <Reader />
          </Errored>
        </ConvexProvider>
      ));
      return dispose;
    });

    expect(postsStatus.isSkipped()).toBe(true);
    expect(calls.onUpdate).toHaveLength(1);

    // Upstream user query errors -> dependent status reports error without tripping Errored.
    calls.onUpdate[0]!.emitError(new Error('upstream user failed'));
    await flush();
    expect(boundaryErrors).toEqual([]);
    expect(postsStatus.status()).toBe('error');
    expect(postsStatus.isError()).toBe(true);
    expect(postsStatus.error()?.message).toBe('upstream user failed');

    // Upstream user recovers -> dependent query subscribes and resolves.
    calls.onUpdate[0]!.emit({ id: 'u1' });
    await flush();
    expect(calls.onUpdate).toHaveLength(2);
    expect(calls.onUpdate[1]!.args).toEqual({ userId: 'u1' });
    calls.onUpdate[1]!.emit(['post-1']);
    flushSignals();
    expect(postsStatus.status()).toBe('success');
    expect(postsStatus.data()).toEqual(['post-1']);

    dispose();
  });

  test('mock harness isolates cache entries across distinct query references with equal args', async () => {
    const harness = createMockConvexClient();
    const { makeFunctionReference } = await import('convex/server');
    const q1 = makeFunctionReference<'query', Record<string, never>, string>(
      'items:first',
    );
    const q2 = makeFunctionReference<'query', Record<string, never>, string>(
      'items:second',
    );
    harness.setCachedQueryResult(q1, {}, 'from-first');

    let val1!: () => string | undefined;
    let val2!: () => string | undefined;

    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={harness.client}>
          {(() => {
            val1 = createQuery(q1);
            val2 = createQuery(q2);
            return null;
          })()}
        </ConvexProvider>
      ));
      return dispose;
    });

    expect(val1()).toBe('from-first');
    expect(val2).toThrow(NotReadyError);
    dispose();
  });

  test('hides previous status data when changed args commit', async () => {
    const { client, calls } = createMockConvexClient();
    const [recordId, setRecordId] = createSignal('rec-a');
    let queryStatus!: ReturnType<typeof createQueryWithStatus<GetItemQuery>>;
    let readValue!: () => string | null | undefined;

    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={client}>
          {(() => {
            queryStatus = createQueryWithStatus(getItemRef, () => ({
              id: recordId(),
            }));
            readValue = createQuery(getItemRef, () => ({ id: recordId() }));
            return null;
          })()}
        </ConvexProvider>
      ));
      return dispose;
    });

    calls.onUpdate[0]!.emit('record-A');
    flushSignals();
    calls.onUpdate[1]!.emit('record-A');
    await flush();
    expect(queryStatus.data()).toBe('record-A');
    expect(queryStatus.status()).toBe('success');
    expect(readValue()).toBe('record-A');

    // A status consumer must see loading for B at the Solid commit boundary.
    setRecordId('rec-b');
    flushSignals();
    expect(queryStatus.data()).toBeUndefined();
    expect(queryStatus.status()).toBe('loading');
    expect(readValue()).toBe('record-A');

    await flush();
    expect(calls.onUpdate).toHaveLength(4);
    calls.onUpdate[2]!.emit('record-B');
    flushSignals();
    calls.onUpdate[3]!.emit('record-B');
    await flush();
    expect(queryStatus.data()).toBe('record-B');
    expect(readValue()).toBe('record-B');

    dispose();
  });

  test('compile-time enforcement requires args when query declares required args', () => {
    const { client } = createMockConvexClient();
    createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={client}>
          {(() => {
            // @ts-expect-error getItemRef requires `{ id: string }` or `'skip'`
            createQuery(getItemRef);
            // Zero-arg query allows omitted args
            createQuery(futureListRef);
            createQuery(futureListRef, 'skip');
            return null;
          })()}
        </ConvexProvider>
      ));
      dispose();
    });
  });
});
