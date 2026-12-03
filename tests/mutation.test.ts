import { describe, expect, test } from 'bun:test';
import type { FunctionReference } from 'convex/server';
import { createRoot } from 'solid-js';
import { createMutation } from '../src/mutation.js';

describe('createMutation', () => {
  test('module exports createMutation function', async () => {
    const mod = await import('../src/mutation.js');
    expect(typeof mod.createMutation).toBe('function');
  });

  test('createMutation throws outside provider', () => {
    createRoot(dispose => {
      const mockRef = {
        _type: 'mutation',
      } as unknown as FunctionReference<'mutation'>;

      expect(() => createMutation(mockRef)).toThrow(
        /useConvexClient must be used/,
      );
      dispose();
    });
  });
});
