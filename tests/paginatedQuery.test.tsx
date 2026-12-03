import { describe, expect, test } from 'bun:test';
import type {
  FunctionReference,
  PaginationOptions,
  PaginationResult,
} from 'convex/server';
import { createEffect, createRoot, createSignal } from 'solid-js';
import { createPaginatedQuery } from '../src/paginatedQuery.js';
import { ConvexProvider } from '../src/provider.js';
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
      <ConvexProvider client={client}>
        {(() => {
          page = createPaginatedQuery(
            listMessagesRef,
            { channel: 'general' },
            { initialNumItems: 5 },
          );
          return null;
        })()}
      </ConvexProvider>;
      return dispose;
    });

    expect(calls.onPaginatedUpdate).toHaveLength(1);
    expect(calls.onPaginatedUpdate[0]!.args).toEqual({ channel: 'general' });
    expect(calls.onPaginatedUpdate[0]!.options).toEqual({ initialNumItems: 5 });
    expect(page.status()).toBe('LoadingFirstPage');
    expect(page.isLoading()).toBe(true);
    expect(page.results()).toEqual([]);

    calls.onPaginatedUpdate[0]!.emit([{ id: '1', body: 'hi' }], 'CanLoadMore');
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
      <ConvexProvider client={client}>
        {(() => {
          page = createPaginatedQuery(
            listMessagesRef,
            () => (channel() ? { channel: channel()! } : 'skip'),
            { initialNumItems: 10 },
          );
          return null;
        })()}
      </ConvexProvider>;
      return dispose;
    });

    calls.onPaginatedUpdate[0]!.emit([{ id: '1', body: 'a1' }], 'CanLoadMore');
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
      <ConvexProvider client={errHarness.client}>
        {(() => {
          errPage = createPaginatedQuery(
            listMessagesRef,
            { channel: 'err' },
            { initialNumItems: 5 },
          );
          return null;
        })()}
      </ConvexProvider>;
      return dispose;
    });
    const boom = new Error('InvalidCursor');
    errHarness.calls.onPaginatedUpdate[0]!.emitError(boom);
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
      <ConvexProvider client={oldHarness.client}>
        {(() => {
          oldPage = createPaginatedQuery(
            listMessagesRef,
            { channel: 'old' },
            { initialNumItems: 5 },
          );
          return null;
        })()}
      </ConvexProvider>;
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
      <ConvexProvider client={ssrHarness.client}>
        {(() => {
          ssrPage = createPaginatedQuery(
            listMessagesRef,
            { channel: 'ssr' },
            { initialNumItems: 5 },
          );
          return null;
        })()}
      </ConvexProvider>;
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
          createEffect(() => {
            if (page.status() === 'CanLoadMore') {
              immediateLoadMoreResult = page.loadMore(5);
            }
          });
          return null;
        })()}
      </ConvexProvider>;
      return dispose;
    });

    expect(calls.onPaginatedUpdate[0]!.args).toEqual({ channel: 'general' });
    calls.onPaginatedUpdate[0]!.emit([{ id: '1', body: 'hi' }], 'CanLoadMore');
    expect(immediateLoadMoreResult).toBe(true);
    expect(calls.onPaginatedUpdate[0]!.loadMoreCalls).toEqual([5]);

    // Changing only the stripped paginationOpts cursor must NOT re-subscribe or reset results!
    setCursor('cursor_2');
    await flush();
    expect(calls.onPaginatedUpdate).toHaveLength(1);
    expect(page.results()).toEqual([{ id: '1', body: 'hi' }]);

    dispose();
  });

  test('compile-time rejects non-paginated queries', () => {
    const { client } = createMockConvexClient();
    createRoot(dispose => {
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
      </ConvexProvider>;
      dispose();
    });
  });
});
