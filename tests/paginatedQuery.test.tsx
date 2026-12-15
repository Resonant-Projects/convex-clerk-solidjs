import { flush as flushSignals } from 'solid-js';
import { mount } from './harness/mount.js';
import { describe, expect, test } from 'bun:test';
import type {
  FunctionReference,
  PaginationOptions,
  PaginationResult,
} from 'convex/server';
import { createTrackedEffect, createRoot, createSignal } from 'solid-js';
import { createPaginatedQuery } from '../src/paginatedQuery.js';
import { ConvexProvider } from '../src/provider.js';
import { createQuery } from '../src/query.js';
import { createMockConvexClient } from './helpers.js';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

interface MessageItem {
  id: string;
  body: string;
}

type ListMessagesQuery = FunctionReference<
  'query',
  'public',
  { channel: string; paginationOpts: PaginationOptions },
  PaginationResult<MessageItem>
>;

type BadNonPaginatedQuery = FunctionReference<
  'query',
  'public',
  { id: string },
  string
>;

const listMessagesRef = { _type: 'query' } as unknown as ListMessagesQuery;
const nonPaginatedRef = { _type: 'query' } as unknown as BadNonPaginatedQuery;

describe('createPaginatedQuery', () => {
  test('excludes paginationOpts from caller args, tracks results/status, and invokes loadMore', () => {
    const { client, calls } = createMockConvexClient();
    let page!: ReturnType<typeof createPaginatedQuery<ListMessagesQuery>>;

    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={client}>
          {(() => {
            page = createPaginatedQuery(
              listMessagesRef,
              { channel: 'general' },
              { initialNumItems: 5 },
            );
            return null;
          })()}
        </ConvexProvider>
      ));
      return dispose;
    });

    expect(calls.onPaginatedUpdate).toHaveLength(1);
    expect(calls.onPaginatedUpdate[0]!.args).toEqual({ channel: 'general' });
    expect(calls.onPaginatedUpdate[0]!.options).toEqual({ initialNumItems: 5 });
    expect(page.status()).toBe('LoadingFirstPage');
    expect(page.isLoading()).toBe(true);
    expect(page.results()).toEqual([]);

    calls.onPaginatedUpdate[0]!.emit([{ id: '1', body: 'hi' }], 'CanLoadMore');
    flushSignals();
    expect(page.status()).toBe('CanLoadMore');
    expect(page.isLoading()).toBe(false);
    expect(page.results()).toEqual([{ id: '1', body: 'hi' }]);

    expect(page.loadMore(5)).toBe(true);
    expect(calls.onPaginatedUpdate[0]!.loadMoreCalls).toEqual([5]);

    calls.onPaginatedUpdate[0]!.emit(
      [
        { id: '1', body: 'hi' },
        { id: '2', body: 'done' },
      ],
      'Exhausted',
    );
    flushSignals();
    expect(page.status()).toBe('Exhausted');
    expect(page.loadMore(5)).toBe(false);

    dispose();
    expect(calls.onPaginatedUpdate[0]!.unsubscribed).toBe(true);
  });

  test('guards retained loadMore references after arg change, skip, and disposal', async () => {
    const { client, calls } = createMockConvexClient();
    const [channel, setChannel] = createSignal<string | null>('a');
    let page!: ReturnType<typeof createPaginatedQuery<ListMessagesQuery>>;

    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={client}>
          {(() => {
            page = createPaginatedQuery(
              listMessagesRef,
              () => (channel() ? { channel: channel()! } : 'skip'),
              { initialNumItems: 10 },
            );
            return null;
          })()}
        </ConvexProvider>
      ));
      return dispose;
    });

    calls.onPaginatedUpdate[0]!.emit([{ id: '1', body: 'a1' }], 'CanLoadMore');
    flushSignals();
    const retainedLoadMore = page.loadMore;

    // Switching args invalidates old subscription and resets state.
    setChannel('b');
    await flush();
    expect(calls.onPaginatedUpdate[0]!.unsubscribed).toBe(true);
    expect(page.results()).toEqual([]);
    expect(page.status()).toBe('LoadingFirstPage');
    // Stale loadMore before 'b' emits any page returns false safely.
    expect(retainedLoadMore(10)).toBe(false);
    expect(calls.onPaginatedUpdate[0]!.loadMoreCalls).toEqual([]);

    // Switching to 'skip' disables subscription and sets 'Skipped'.
    setChannel(null);
    await flush();
    expect(calls.onPaginatedUpdate[1]!.unsubscribed).toBe(true);
    expect(page.status()).toBe('Skipped');
    expect(page.isSkipped()).toBe(true);
    expect(page.isLoading()).toBe(false);
    expect(retainedLoadMore(10)).toBe(false);

    dispose();
    expect(retainedLoadMore(10)).toBe(false);
  });

  test('handles cached values, errors, missing method, and disabled client', () => {
    // 1. Query error via onError callback
    const errHarness = createMockConvexClient();
    let errPage!: ReturnType<typeof createPaginatedQuery<ListMessagesQuery>>;
    const disposeErr = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={errHarness.client}>
          {(() => {
            errPage = createPaginatedQuery(
              listMessagesRef,
              { channel: 'err' },
              { initialNumItems: 5 },
            );
            return null;
          })()}
        </ConvexProvider>
      ));
      return dispose;
    });
    const boom = new Error('InvalidCursor');
    errHarness.calls.onPaginatedUpdate[0]!.emitError(boom);
    flushSignals();
    expect(errPage.isError()).toBe(true);
    expect(errPage.error()).toBe(boom);
    expect(errPage.isLoading()).toBe(false);
    disposeErr();

    // 2. Missing onPaginatedUpdate_experimental surfaces descriptive Error
    const oldHarness = createMockConvexClient({
      omitPaginatedExperimental: true,
    });
    let oldPage!: ReturnType<typeof createPaginatedQuery<ListMessagesQuery>>;
    const disposeOld = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={oldHarness.client}>
          {(() => {
            oldPage = createPaginatedQuery(
              listMessagesRef,
              { channel: 'old' },
              { initialNumItems: 5 },
            );
            return null;
          })()}
        </ConvexProvider>
      ));
      return dispose;
    });
    expect(oldPage.isError()).toBe(true);
    expect(oldPage.error()?.message).toContain(
      'onPaginatedUpdate_experimental',
    );
    disposeOld();

    // 3. Disabled SSR client stays safe without throwing
    const ssrHarness = createMockConvexClient({ disabled: true });
    let ssrPage!: ReturnType<typeof createPaginatedQuery<ListMessagesQuery>>;
    const disposeSsr = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={ssrHarness.client}>
          {(() => {
            ssrPage = createPaginatedQuery(
              listMessagesRef,
              { channel: 'ssr' },
              { initialNumItems: 5 },
            );
            return null;
          })()}
        </ConvexProvider>
      ));
      return dispose;
    });
    expect(ssrPage.status()).toBe('LoadingFirstPage');
    expect(ssrPage.error()).toBeNull();
    expect(ssrPage.loadMore(5)).toBe(false);
    disposeSsr();
  });

  test('installs loadMore before publishing CanLoadMore and strips runtime paginationOpts', async () => {
    const { client, calls } = createMockConvexClient();
    const [cursor, setCursor] = createSignal<string | null>(null);
    let page!: ReturnType<typeof createPaginatedQuery<ListMessagesQuery>>;
    let immediateLoadMoreResult = false;

    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={client}>
          {(() => {
            page = createPaginatedQuery(
              listMessagesRef,
              () =>
                ({
                  channel: 'general',
                  // Extra runtime paginationOpts passed through an existing object must be stripped.
                  paginationOpts: { cursor: cursor(), numItems: 5 },
                }) as unknown as { channel: string },
              { initialNumItems: 5 },
            );
            createTrackedEffect(() => {
              if (page.status() === 'CanLoadMore') {
                immediateLoadMoreResult = page.loadMore(5);
              }
            });
            return null;
          })()}
        </ConvexProvider>
      ));
      return dispose;
    });

    expect(calls.onPaginatedUpdate[0]!.args).toEqual({ channel: 'general' });
    calls.onPaginatedUpdate[0]!.emit([{ id: '1', body: 'hi' }], 'CanLoadMore');
    flushSignals();
    expect(immediateLoadMoreResult).toBe(true);
    expect(calls.onPaginatedUpdate[0]!.loadMoreCalls).toEqual([5]);

    // Changing only the stripped paginationOpts cursor must NOT re-subscribe or reset results!
    setCursor('cursor_2');
    await flush();
    expect(calls.onPaginatedUpdate).toHaveLength(1);
    expect(page.results()).toEqual([{ id: '1', body: 'hi' }]);

    dispose();
  });

  test('surfaces invalid reactive args via error status and recovers when valid again', async () => {
    const { client, calls } = createMockConvexClient();
    type BigIntPaginatedQuery = FunctionReference<
      'query',
      'public',
      { count: bigint; paginationOpts: PaginationOptions },
      PaginationResult<MessageItem>
    >;
    const bigIntPaginatedRef = {
      _type: 'query',
    } as unknown as BigIntPaginatedQuery;

    const [queryArgs, setQueryArgs] = createSignal<{ count: bigint }>({
      count: 7n,
    });
    let page!: ReturnType<typeof createPaginatedQuery<BigIntPaginatedQuery>>;

    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={client}>
          {(() => {
            page = createPaginatedQuery(bigIntPaginatedRef, queryArgs, {
              initialNumItems: 5,
            });
            return null;
          })()}
        </ConvexProvider>
      ));
      return dispose;
    });

    expect(calls.onPaginatedUpdate).toHaveLength(1);
    calls.onPaginatedUpdate[0]!.emit([{ id: '1', body: 'ok' }], 'CanLoadMore');
    flushSignals();
    expect(page.results()).toEqual([{ id: '1', body: 'ok' }]);

    setQueryArgs({ count: 2n ** 64n });
    await flush();
    expect(calls.onPaginatedUpdate[0]!.unsubscribed).toBe(true);
    expect(page.isError()).toBe(true);
    expect(page.error()).toBeInstanceOf(Error);
    expect(page.isLoading()).toBe(false);
    expect(page.results()).toEqual([]);
    expect(page.loadMore(5)).toBe(false);

    // Recovers when args become valid again.
    setQueryArgs({ count: 9n });
    await flush();
    expect(calls.onPaginatedUpdate).toHaveLength(2);
    expect(page.isError()).toBe(false);
    expect(page.error()).toBeNull();
    calls.onPaginatedUpdate[1]!.emit(
      [{ id: '2', body: 'recovered' }],
      'Exhausted',
    );
    flushSignals();
    expect(page.results()).toEqual([{ id: '2', body: 'recovered' }]);

    dispose();
  });

  test('skips evaluating options accessor while query args resolve to "skip"', async () => {
    const { client, calls } = createMockConvexClient();
    const [selection, setSelection] = createSignal<{
      channel: string;
      pageSize: number;
    } | null>(null);
    let optionsEvaluations = 0;

    let page!: ReturnType<typeof createPaginatedQuery<ListMessagesQuery>>;

    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={client}>
          {(() => {
            page = createPaginatedQuery(
              listMessagesRef,
              () => {
                const current = selection();
                return current ? { channel: current.channel } : 'skip';
              },
              () => {
                optionsEvaluations += 1;
                const current = selection();
                if (!current) {
                  throw new Error('options read while skipped');
                }
                return { initialNumItems: current.pageSize };
              },
            );
            return null;
          })()}
        </ConvexProvider>
      ));
      return dispose;
    });

    expect(optionsEvaluations).toBe(0);
    expect(page.isSkipped()).toBe(true);
    expect(calls.onPaginatedUpdate).toHaveLength(0);

    setSelection({ channel: 'alerts', pageSize: 15 });
    await flush();
    expect(optionsEvaluations).toBe(1);
    expect(calls.onPaginatedUpdate).toHaveLength(1);
    expect(calls.onPaginatedUpdate[0]!.args).toEqual({ channel: 'alerts' });
    expect(calls.onPaginatedUpdate[0]!.options).toEqual({
      initialNumItems: 15,
    });

    dispose();
  });

  test('surfaces dependent args and options getter errors through error() and binds cached loadMore to new subscription', async () => {
    const { client, calls } = createMockConvexClient();
    const [shouldThrowArgs, setShouldThrowArgs] = createSignal(false);
    const [shouldThrowOpts, setShouldThrowOpts] = createSignal(false);
    const [active, setActive] = createSignal(true);
    let page!: ReturnType<typeof createPaginatedQuery<ListMessagesQuery>>;

    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={client}>
          {(() => {
            page = createPaginatedQuery(
              listMessagesRef,
              () => {
                if (!active()) return 'skip';
                if (shouldThrowArgs()) {
                  throw new Error('upstream query failed');
                }
                return { channel: 'general' };
              },
              () => {
                if (shouldThrowOpts()) {
                  throw new Error('bad options accessor');
                }
                return { initialNumItems: 10 };
              },
            );
            return null;
          })()}
        </ConvexProvider>
      ));
      return dispose;
    });

    expect(calls.onPaginatedUpdate).toHaveLength(1);
    calls.onPaginatedUpdate[0]!.emit([{ id: '1', body: 'hi' }], 'CanLoadMore');
    flushSignals();
    expect(page.results()).toEqual([{ id: '1', body: 'hi' }]);

    // Args getter throws -> publishes via error() and recovers when cleared.
    setShouldThrowArgs(true);
    await flush();
    expect(page.isError()).toBe(true);
    expect(page.error()?.message).toBe('upstream query failed');
    setShouldThrowArgs(false);
    await flush();
    expect(calls.onPaginatedUpdate).toHaveLength(2);
    // Subscription 2 reads cached payload from Subscription 1; loadMore must bind to Subscription 2!
    expect(page.results()).toEqual([{ id: '1', body: 'hi' }]);
    expect(page.status()).toBe('CanLoadMore');
    expect(calls.onPaginatedUpdate[0]!.unsubscribed).toBe(true);
    expect(calls.onPaginatedUpdate[1]!.unsubscribed).toBe(false);
    expect(page.loadMore(5)).toBe(true);
    expect(calls.onPaginatedUpdate[1]!.loadMoreCalls).toEqual([5]);

    // Options getter throws -> publishes via error() and recovers.
    setShouldThrowOpts(true);
    await flush();
    expect(page.isError()).toBe(true);
    expect(page.error()?.message).toBe('bad options accessor');
    setShouldThrowOpts(false);
    setActive(false);
    await flush();
    expect(page.isSkipped()).toBe(true);
    expect(page.isError()).toBe(false);

    dispose();
  });

  test('hides previous results and blocks stale loadMore synchronously when reactive args change', async () => {
    const { client, calls } = createMockConvexClient();
    const [channel, setChannel] = createSignal('room-a');
    let page!: ReturnType<typeof createPaginatedQuery<ListMessagesQuery>>;

    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={client}>
          {(() => {
            page = createPaginatedQuery(
              listMessagesRef,
              () => ({ channel: channel() }),
              { initialNumItems: 5 },
            );
            return null;
          })()}
        </ConvexProvider>
      ));
      return dispose;
    });

    calls.onPaginatedUpdate[0]!.emit(
      [{ id: '1', body: 'room-a' }],
      'CanLoadMore',
    );
    flushSignals();
    expect(page.results()).toEqual([{ id: '1', body: 'room-a' }]);

    // Synchronously right after switching channel (when the argument update commits):
    // previous results are hidden and loadMore refuses to target room-a!
    setChannel('room-b');
    flushSignals();
    expect(page.results()).toEqual([]);
    expect(page.status()).toBe('LoadingFirstPage');
    expect(page.loadMore(5)).toBe(false);
    expect(calls.onPaginatedUpdate[0]!.loadMoreCalls).toEqual([]);

    await flush();
    expect(calls.onPaginatedUpdate).toHaveLength(2);
    calls.onPaginatedUpdate[1]!.emit(
      [{ id: '2', body: 'room-b' }],
      'CanLoadMore',
    );
    flushSignals();
    expect(page.results()).toEqual([{ id: '2', body: 'room-b' }]);
    expect(page.loadMore(5)).toBe(true);
    expect(calls.onPaginatedUpdate[1]!.loadMoreCalls).toEqual([5]);

    dispose();
  });

  test('compile-time rejects non-paginated queries', () => {
    const { client } = createMockConvexClient();
    createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={client}>
          {(() => {
            createPaginatedQuery(
              // @ts-expect-error non-paginated query missing paginationOpts/PaginationResult
              nonPaginatedRef,
              { id: '1' },
              { initialNumItems: 5 },
            );
            return null;
          })()}
        </ConvexProvider>
      ));
      dispose();
    });
  });
});

test.each(['args', 'options'] as const)(
  'waits for native async data in pagination %s',
  async input => {
    const { client, calls } = createMockConvexClient();
    let page!: ReturnType<typeof createPaginatedQuery<ListMessagesQuery>>;
    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={client}>
          {(() => {
            const channel = createQuery(nonPaginatedRef, { id: 'settings' });
            page = createPaginatedQuery(
              listMessagesRef,
              input === 'args'
                ? () => ({ channel: channel() ?? 'general' })
                : { channel: 'general' },
              input === 'options'
                ? () => ({ initialNumItems: channel()?.length ?? 0 })
                : { initialNumItems: 4 },
            );
            return null;
          })()}
        </ConvexProvider>
      ));
      return dispose;
    });

    expect(page.isLoading()).toBe(true);
    expect(page.isSkipped()).toBe(false);
    expect(page.error()).toBeNull();
    expect(calls.onPaginatedUpdate).toHaveLength(0);

    calls.onUpdate[0]!.emit('tech');
    await flush();
    expect(calls.onPaginatedUpdate).toHaveLength(1);
    expect(calls.onPaginatedUpdate[0]!.args).toEqual({
      channel: input === 'args' ? 'tech' : 'general',
    });
    expect(calls.onPaginatedUpdate[0]!.options).toEqual({ initialNumItems: 4 });
    dispose();
  },
);
