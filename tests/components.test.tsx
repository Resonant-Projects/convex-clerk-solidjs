import { mount } from './harness/mount.js';
import { describe, expect, test } from 'bun:test';
import { createRoot, onCleanup } from 'solid-js';
import {
  AuthLoading,
  Authenticated,
  ConvexProvider,
  ConvexProviderWithAuth,
  Unauthenticated,
} from '../src/index.js';
import { createMockAuthBridge, createMockConvexClient } from './helpers.js';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('Auth control-flow components', () => {
  test('Authenticated/Unauthenticated/AuthLoading mount and unmount on Backend Auth State and Session Key switches', async () => {
    const { client, calls } = createMockConvexClient();
    const bridge = createMockAuthBridge({
      isLoading: true,
      isAuthenticated: false,
      sessionKey: 'user1:orgA',
    });

    let authedMounts = 0;
    let authedUnmounts = 0;
    let unauthedMounts = 0;
    let loadingMounts = 0;

    const AuthedChild = () => {
      authedMounts += 1;
      onCleanup(() => {
        authedUnmounts += 1;
      });
      return null;
    };
    const UnauthedChild = () => {
      unauthedMounts += 1;
      return null;
    };
    const LoadingChild = () => {
      loadingMounts += 1;
      return null;
    };

    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProviderWithAuth client={client} useAuth={bridge.useAuth}>
          <AuthLoading>
            <LoadingChild />
          </AuthLoading>
          <Authenticated>
            <AuthedChild />
          </Authenticated>
          <Unauthenticated>
            <UnauthedChild />
          </Unauthenticated>
        </ConvexProviderWithAuth>
      ));
      return dispose;
    });

    expect(loadingMounts).toBe(1);
    expect(authedMounts).toBe(0);
    expect(unauthedMounts).toBe(0);

    bridge.setIsLoading(false);
    await flush();
    expect(unauthedMounts).toBe(1);
    expect(authedMounts).toBe(0);

    bridge.setIsAuthenticated(true);
    await flush();
    expect(loadingMounts).toBe(2);
    expect(authedMounts).toBe(0);

    calls.setAuth[1]!.onChange(true);
    await flush();
    expect(authedMounts).toBe(1);
    expect(authedUnmounts).toBe(0);

    // Session Key switch must unmount <Authenticated> immediately.
    bridge.setSessionKey('user1:orgB');
    await flush();
    expect(authedUnmounts).toBe(1);
    expect(loadingMounts).toBe(3);

    calls.setAuth[2]!.onChange(true);
    await flush();
    expect(authedMounts).toBe(2);

    dispose();
    expect(authedUnmounts).toBe(2);
  });

  test('renders Unauthenticated under plain ConvexProvider', () => {
    const { client } = createMockConvexClient();
    const mounted: string[] = [];

    const Probe = (props: { name: string }) => {
      mounted.push(props.name);
      return null;
    };

    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProvider client={client}>
          <AuthLoading>
            <Probe name="loading" />
          </AuthLoading>
          <Authenticated>
            <Probe name="authed" />
          </Authenticated>
          <Unauthenticated>
            <Probe name="unauthed" />
          </Unauthenticated>
        </ConvexProvider>
      ));
      return dispose;
    });

    expect(mounted).toEqual(['unauthed']);
    dispose();
  });
});
