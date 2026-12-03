import { describe, expect, test } from 'bun:test';
import { createMockConvexClient } from './helpers.js';

describe('provider and context modules', () => {
  test('provider module exports generic providers and hooks', async () => {
    const mod = await import('../src/provider.js');
    expect(typeof mod.ConvexProvider).toBe('function');
    expect(typeof mod.ConvexProviderWithAuth).toBe('function');
    expect(typeof mod.useConvexClient).toBe('function');
    expect(typeof mod.useConvexAuth).toBe('function');
  });

  test('context module does not call clearAuth (uses null-fetcher setAuth)', async () => {
    const src = await Bun.file('./src/context.ts').text();
    expect(src).toContain('async () => null');
    expect(src).not.toContain('client.clearAuth');
  });

  test('createMockConvexClient tracks setAuth calls', () => {
    const { client, calls } = createMockConvexClient();
    client.setAuth(
      async () => 'token',
      () => {},
    );
    expect(calls.setAuth).toHaveLength(1);
  });
});
