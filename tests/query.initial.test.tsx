import { expect, test } from 'bun:test';
import { makeFunctionReference } from 'convex/server';
import { createRenderEffect, createRoot, createSignal, flush } from 'solid-js';
import {
  ConvexProvider,
  createQueryWithStatus,
  type QueryStatus,
  type SkipToken,
} from '../src/index.js';
import { mount } from './harness/mount.js';
import { createMockConvexClient } from './helpers.js';

const item = makeFunctionReference<'query', { id: string }, string | null>(
  'items:current',
);
const settle = async () => {
  await Promise.resolve();
  flush();
};

function setup(
  queryImpl: (_ref: unknown, args: { id: string }) => Promise<string | null>,
  initialId: string | SkipToken = 'first',
) {
  const { client, calls } = createMockConvexClient({ queryImpl });
  const [id, setId] = createSignal(initialId);
  let query!: QueryStatus<string | null>;
  let errorReads = 0;
  const dispose = createRoot(dispose => {
    mount(() => (
      <ConvexProvider client={client}>
        {(() => {
          query = createQueryWithStatus(
            item,
            () => (id() === 'skip' ? 'skip' : { id: id() }),
            { initialQuery: true },
          );
          createRenderEffect(
            () => {
              errorReads += 1;
              return query.error();
            },
            () => {},
          );
          return null;
        })()}
      </ConvexProvider>
    ));
    return dispose;
  });
  return { calls, query, setId, dispose, errorReads: () => errorReads };
}

test('uses an initial null result when the SDK promise settles before live data', async () => {
  const initial = Promise.withResolvers<string | null>();
  const { calls, query, dispose } = setup(() => initial.promise);
  expect(calls.query).toEqual([{ ref: item, args: { id: 'first' } }]);
  expect(query.status()).toBe('loading');
  initial.resolve(null);
  await settle();
  expect(query.status()).toBe('success');
  expect(query.data()).toBeNull();
  expect(query.error()).toBeNull();

  calls.onUpdate[0]?.emit('created item');
  flush();
  expect(query.data()).toBe('created item');
  dispose();
});

test('surfaces an initial rejection and recovers on a live result', async () => {
  const initial = Promise.withResolvers<string | null>();
  const { calls, query, dispose } = setup(() => initial.promise);
  const failure = new Error('Initial request failed');
  initial.reject(failure);
  await settle();

  expect(query.status()).toBe('error');
  expect(query.error()).toBe(failure);
  expect(query.data()).toBeUndefined();
  calls.onUpdate[0]?.emit('recovered item');
  flush();
  expect(query.status()).toBe('success');
  expect(query.error()).toBeNull();
  expect(query.data()).toBe('recovered item');
  dispose();
});

test.each(['result', 'failure'] as const)(
  'does not replace live data with a late one-shot %s',
  async kind => {
    const initial = Promise.withResolvers<string | null>();
    const { calls, query, dispose } = setup(() => initial.promise);
    calls.onUpdate[0]?.emit('live item');
    flush();
    if (kind === 'result') initial.resolve('old item');
    else initial.reject(new Error('Old failure'));
    await settle();
    expect(query.data()).toBe('live item');
    expect(query.error()).toBeNull();
    expect(query.status()).toBe('success');
    dispose();
  },
);

test('ignores all replies for a previous record and derives loading in one pass', async () => {
  const first = Promise.withResolvers<string | null>();
  const second = Promise.withResolvers<string | null>();
  const { calls, query, setId, dispose, errorReads } = setup((_ref, args) =>
    args.id === 'first' ? first.promise : second.promise,
  );
  const previousReads = errorReads();
  setId('second');
  flush();
  expect(errorReads() - previousReads).toBe(1);
  expect(calls.onUpdate[0]?.unsubscribed).toBe(true);
  expect(calls.query.map(call => call.args)).toEqual([
    { id: 'first' },
    { id: 'second' },
  ]);
  first.resolve('stale initial item');
  calls.onUpdate[0]?.emit('stale live item');
  calls.onUpdate[0]?.emitError(new Error('Stale error'));
  await settle();
  expect(query.data()).toBeUndefined();
  expect(query.error()).toBeNull();
  expect(query.status()).toBe('loading');

  second.resolve('second item');
  await settle();
  expect(query.data()).toBe('second item');
  dispose();
});

test.each(['skip', 'dispose'] as const)(
  'does not publish any pending reply after %s',
  async end => {
    const pending = Promise.withResolvers<string | null>();
    const { calls, query, setId, dispose } = setup(
      () => pending.promise,
      'skip',
    );
    expect(query.status()).toBe('skipped');
    expect(calls.onUpdate).toHaveLength(0);
    expect(calls.query).toHaveLength(0);
    setId('first');
    flush();
    expect(calls.onUpdate).toHaveLength(1);
    expect(calls.query).toHaveLength(1);

    if (end === 'skip') {
      setId('skip');
      flush();
    } else dispose();
    expect(calls.onUpdate[0]?.unsubscribed).toBe(true);
    calls.onUpdate[0]?.emit('late live item');
    pending.resolve('late one-shot item');
    await settle();
    expect(query.data()).toBeUndefined();
    expect(query.error()).toBeNull();
    expect(calls.query).toHaveLength(1);
    if (end === 'skip') dispose();
  },
);
