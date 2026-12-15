import { flush as flushSignals } from 'solid-js';
import { mount } from './harness/mount.js';
import { describe, expect, test } from 'bun:test';
import type { ConnectionState } from 'convex/browser';
import { createRoot } from 'solid-js';
import { createConnectionState } from '../src/connection.js';
import { ConvexProvider } from '../src/provider.js';
import { createMockConvexClient } from './helpers.js';

describe('createConnectionState', () => {
  test('throws outside ConvexProvider', () => {
    createRoot(dispose => {
      expect(() => createConnectionState()).toThrow(
        /useConvexClient must be used/,
      );
      dispose();
    });
  });

  test('tracks initial and updated ConnectionState and unsubscribes on cleanup', () => {
    const harness = createMockConvexClient({
      initialConnectionState: {
        isWebSocketConnected: false,
        hasEverConnected: false,
        connectionCount: 0,
      },
    });
    let state!: () => ConnectionState;

    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={harness.client}>
          {(() => {
            state = createConnectionState();
            return null;
          })()}
        </ConvexProvider>
      ));
      return dispose;
    });

    expect(state().isWebSocketConnected).toBe(false);
    expect(harness.connectionSubscriberCount).toBe(1);

    harness.emitConnectionState({
      isWebSocketConnected: true,
      hasEverConnected: true,
      connectionCount: 1,
      inflightMutations: 2,
      hasInflightRequests: true,
    });
    flushSignals();

    expect(state().isWebSocketConnected).toBe(true);
    expect(state().hasEverConnected).toBe(true);
    expect(state().inflightMutations).toBe(2);

    dispose();
    expect(harness.connectionSubscriberCount).toBe(0);
  });

  test('returns safe disconnected snapshot when client.disabled is true (SSR)', () => {
    const ssrHarness = createMockConvexClient({ disabled: true });
    let state!: () => ConnectionState;

    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={ssrHarness.client}>
          {(() => {
            state = createConnectionState();
            return null;
          })()}
        </ConvexProvider>
      ));
      return dispose;
    });

    expect(state()).toEqual({
      hasInflightRequests: false,
      isWebSocketConnected: false,
      timeOfOldestInflightRequest: null,
      hasEverConnected: false,
      connectionCount: 0,
      connectionRetries: 0,
      inflightMutations: 0,
      inflightActions: 0,
    });
    dispose();
  });

  test('gives each disabled hook an independent ConnectionState snapshot copy', () => {
    const ssrHarness = createMockConvexClient({ disabled: true });
    let firstState!: () => ConnectionState;
    let secondState!: () => ConnectionState;

    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={ssrHarness.client}>
          {(() => {
            firstState = createConnectionState();
            secondState = createConnectionState();
            return null;
          })()}
        </ConvexProvider>
      ));
      return dispose;
    });

    firstState().isWebSocketConnected = true;
    firstState().connectionCount = 99;
    expect(secondState().isWebSocketConnected).toBe(false);
    expect(secondState().connectionCount).toBe(0);
    dispose();
  });
});
