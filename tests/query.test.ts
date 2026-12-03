import { describe, expect, test } from 'bun:test';
import type { FunctionReference } from 'convex/server';
import { createRoot } from 'solid-js';
import { createQuery, createQueryWithStatus } from '../src/query.js';

describe('query module surface & provider check', () => {
  test('createQuery throws outside provider', () => {
    createRoot(dispose => {
      const mockRef = {
        _type: 'query',
      } as unknown as FunctionReference<'query'>;

      expect(() => createQuery(mockRef)).toThrow(
        /useConvexClient must be used/,
      );
      dispose();
    });
  });

  test('createQueryWithStatus throws outside provider', () => {
    createRoot(dispose => {
      const mockRef = {
        _type: 'query',
      } as unknown as FunctionReference<'query'>;

      expect(() => createQueryWithStatus(mockRef)).toThrow(
        /useConvexClient must be used/,
      );
      dispose();
    });
  });
});
