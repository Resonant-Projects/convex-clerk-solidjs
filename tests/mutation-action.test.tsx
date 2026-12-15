import { mount } from './harness/mount.js';
import { describe, expect, test } from 'bun:test';
import type {
  FunctionReference,
  FunctionReference_future,
} from 'convex/server';
import { createRoot } from 'solid-js';
import { createAction } from '../src/action.js';
import { createMutation } from '../src/mutation.js';
import { ConvexProvider } from '../src/provider.js';
import { createMockConvexClient } from './helpers.js';

type CreateTodoMutation = FunctionReference<
  'mutation',
  'public',
  { text: string },
  string
>;
type PingMutation = FunctionReference<
  'mutation',
  'public',
  Record<string, never>,
  null
>;
type FutureAction = FunctionReference_future<
  'action',
  'public',
  { prompt: string },
  { summary: string }
>;
type ZeroArgAction = FunctionReference<
  'action',
  'public',
  Record<string, never>,
  boolean
>;

const createTodoRef = { _type: 'mutation' } as unknown as CreateTodoMutation;
const pingRef = { _type: 'mutation' } as unknown as PingMutation;
const summarizeRef = { _type: 'action' } as unknown as FutureAction;
const healthCheckRef = { _type: 'action' } as unknown as ZeroArgAction;

describe('createMutation & createAction runtime + typing', () => {
  test('invokes mutations and actions with forwarded args and defaults zero-arg calls to {}', async () => {
    const { client, calls } = createMockConvexClient({
      mutationImpl: async (_ref, args) =>
        'text' in args ? `id:${args.text}` : null,
      actionImpl: async (_ref, args) =>
        'prompt' in args ? { summary: `sum:${args.prompt}` } : true,
    });

    let createTodo!: ReturnType<typeof createMutation<CreateTodoMutation>>;
    let ping!: ReturnType<typeof createMutation<PingMutation>>;
    let summarize!: ReturnType<typeof createAction<FutureAction>>;
    let healthCheck!: ReturnType<typeof createAction<ZeroArgAction>>;

    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={client}>
          {(() => {
            createTodo = createMutation(createTodoRef);
            ping = createMutation(pingRef);
            summarize = createAction(summarizeRef);
            healthCheck = createAction(healthCheckRef);
            return null;
          })()}
        </ConvexProvider>
      ));
      return dispose;
    });

    expect(await createTodo({ text: 'write tests' })).toBe('id:write tests');
    expect(await ping()).toBeNull();
    expect(await summarize({ prompt: 'hello' })).toEqual({
      summary: 'sum:hello',
    });
    expect(await healthCheck()).toBe(true);

    expect(calls.mutation.map(c => c.args)).toEqual([
      { text: 'write tests' },
      {},
    ]);
    expect(calls.action.map(c => c.args)).toEqual([{ prompt: 'hello' }, {}]);

    dispose();
  });

  test('converts synchronous client.mutation and client.action throws into rejected promises', async () => {
    const { client } = createMockConvexClient({
      mutationImpl: () => {
        throw new Error('ConvexClient is disabled');
      },
      actionImpl: () => {
        throw new Error('ConvexClient is disabled');
      },
    });

    let runMutation!: ReturnType<typeof createMutation<CreateTodoMutation>>;
    let runAction!: ReturnType<typeof createAction<FutureAction>>;

    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={client}>
          {(() => {
            runMutation = createMutation(createTodoRef);
            runAction = createAction(summarizeRef);
            return null;
          })()}
        </ConvexProvider>
      ));
      return dispose;
    });

    const mutationPromise = runMutation({ text: 'test' });
    const actionPromise = runAction({ prompt: 'test' });

    await expect(mutationPromise).rejects.toThrow('ConvexClient is disabled');
    await expect(actionPromise).rejects.toThrow('ConvexClient is disabled');

    dispose();
  });

  test('compile-time prevents omitting required arguments on mutations and actions', () => {
    const { client } = createMockConvexClient();
    createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={client}>
          {(() => {
            const m = createMutation(createTodoRef);
            const a = createAction(summarizeRef);
            const verifyCompileErrors = () => {
              // @ts-expect-error required mutation args cannot be omitted
              void m();
              // @ts-expect-error required action args cannot be omitted
              void a();
            };
            expect(typeof verifyCompileErrors).toBe('function');
            return null;
          })()}
        </ConvexProvider>
      ));
      dispose();
    });
  });
});
