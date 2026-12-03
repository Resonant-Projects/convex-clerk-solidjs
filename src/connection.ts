import type { ConnectionState } from 'convex/browser';
import { type Accessor, createSignal, onCleanup } from 'solid-js';
import { useConvexClient } from './context.js';

const DISABLED_CONNECTION_STATE: ConnectionState = {
  hasInflightRequests: false,
  isWebSocketConnected: false,
  timeOfOldestInflightRequest: null,
  hasEverConnected: false,
  connectionCount: 0,
  connectionRetries: 0,
  inflightMutations: 0,
  inflightActions: 0,
};

/**
 * Subscribe to the Convex client's WebSocket `ConnectionState` reactively.
 * Safely returns a disconnected snapshot without throwing when the client is
 * disabled (for example during SSR).
 *
 * @returns An accessor yielding the latest `ConnectionState`
 */
export function createConnectionState(): Accessor<ConnectionState> {
  const convex = useConvexClient();

  if (
    convex.disabled ||
    typeof convex.connectionState !== 'function' ||
    typeof convex.subscribeToConnectionState !== 'function'
  ) {
    const [disabledState] = createSignal<ConnectionState>({
      ...DISABLED_CONNECTION_STATE,
    });
    return disabledState;
  }

  const [state, setState] = createSignal<ConnectionState>(
    convex.connectionState(),
  );

  const unsubscribe = convex.subscribeToConnectionState(next => {
    setState(() => next);
  });

  onCleanup(() => {
    unsubscribe();
  });

  return state;
}
