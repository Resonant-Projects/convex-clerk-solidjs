import { describe, expect, test } from 'bun:test';
import type { FunctionReference } from 'convex/server';
import { createRoot } from 'solid-js';
import { createAction } from '../src/action.js';

describe('createAction', () => {
  test('module exports createAction function', async () => {
    const mod = await import('../src/action.js');
    expect(typeof mod.createAction).toBe('function');
  });

  test('createAction throws outside provider', () => {
    createRoot(dispose => {
      const mockRef = {
        _type: 'action',
      } as unknown as FunctionReference<'action'>;

      expect(() => createAction(mockRef)).toThrow(
        /useConvexClient must be used/,
      );
      dispose();
    });
  });
});
