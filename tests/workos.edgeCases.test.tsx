import { flush as flushSignals } from 'solid-js';
import { describe, expect, test } from 'bun:test';
import {
  LoginRequiredError,
  RefreshError,
  type User,
} from '@workos-inc/authkit-js';
import { createRoot } from 'solid-js';
import {
  ConvexProviderWithAuthKit,
  type WorkOSAuth,
  type WorkOSClient,
  type WorkOSCreateClientOptions,
  createWorkOSAuthKitAdapter,
} from '../src/workos/index.js';
import { createMockConvexClient } from './helpers.js';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

const sampleUser: User = {
  object: 'user',
  id: 'user_workos_1',
  email: 'ada@example.com',
  emailVerified: true,
  profilePictureUrl: null,
  firstName: 'Ada',
  lastName: 'Lovelace',
  lastSignInAt: null,
  externalId: undefined,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

describe('createWorkOSAuthKitAdapter race & error recovery edge cases', () => {
  test('rejects non-accessor raw snapshots in ConvexProviderWithAuthKit at setup', () => {
    const { client } = createMockConvexClient();
    const observedErrors: unknown[] = [];
    const originalError = console.error;
    console.error = () => {};

    try {
      const dispose = createRoot(dispose => {
        <ConvexProviderWithAuthKit
          client={client}
          onAuthError={e => observedErrors.push(e)}
          useAuth={() =>
            ({
              isLoading: false,
              user: sampleUser,
              getAccessToken: async () => 'jwt',
            }) as unknown as WorkOSAuth
          }
        >
          {null}
        </ConvexProviderWithAuthKit>;
        return dispose;
      });

      expect(observedErrors).toHaveLength(1);
      expect(String(observedErrors[0])).toMatch(
        /must be a reactive SolidJS Accessor function/,
      );
      dispose();
    } finally {
      console.error = originalError;
    }
  });

  test('clears previous user claims when parser throws, preserves explicit org across same-token sync, and discards superseded hydration', async () => {
    const prevWindow = globalThis.window;
    globalThis.window = {} as Window & typeof globalThis;

    try {
      let currentUser: User | null = { ...sampleUser, id: 'user_a' };
      let currentToken = 'tok-a';
      let capturedOpts: WorkOSCreateClientOptions | undefined;
      let tokenResolver: ((v: string) => void) | undefined;
      let tokenRejecter: ((e: unknown) => void) | undefined;

      const userB: User = { ...sampleUser, id: 'user_b' };

      const adapter = createWorkOSAuthKitAdapter({
        clientId: 'client_123',
        getClaimsFn: (token: string) => {
          if (token === 'tok-a') {
            return { org_id: 'org_a', role: 'admin' } as any;
          }
          if (token === 'tok-explicit-no-org') {
            return { role: 'member' } as any;
          }
          throw new Error('unparseable token');
        },
        createClientFn: async (_id, opts) => {
          capturedOpts = opts;
          return {
            getUser: () => currentUser,
            getAccessToken: async () => {
              if (currentToken === 'tok-pending-resolve') {
                return await new Promise<string>(resolve => {
                  tokenResolver = resolve;
                });
              }
              if (currentToken === 'tok-pending-reject') {
                return await new Promise<string>((_resolve, reject) => {
                  tokenRejecter = reject;
                });
              }
              return currentToken;
            },
            dispose: () => {},
          } as unknown as WorkOSClient;
        },
      });

      await adapter.ready;
      expect(adapter.user()?.id).toBe('user_a');
      expect(adapter.organizationId()).toBe('org_a');
      expect(adapter.role()).toBe('admin');

      // 1. User switches to user_b whose token throws in getClaimsFn -> prior user_a claims must NOT persist!
      capturedOpts?.onRefresh?.({
        user: userB,
        accessToken: 'tok-broken',
        authenticationMethod: 'RefreshToken',
      } as any);
      flushSignals();
      expect(adapter.user()?.id).toBe('user_b');
      expect(adapter.organizationId()).toBeUndefined();
      expect(adapter.role()).toBeUndefined();

      // 2. Explicit callback organizationId is preserved when syncSession re-reads the same token...
      currentUser = userB;
      currentToken = 'tok-explicit-no-org';
      capturedOpts?.onRefresh?.({
        user: userB,
        accessToken: 'tok-explicit-no-org',
        organizationId: 'org_b_explicit',
        authenticationMethod: 'RefreshToken',
      } as any);
      flushSignals();
      expect(adapter.organizationId()).toBe('org_b_explicit');
      await adapter.syncSession();
      expect(adapter.organizationId()).toBe('org_b_explicit');
      // ...but clears when a different token arrives without org_id.
      currentToken = 'tok-broken';
      await adapter.syncSession();
      expect(adapter.organizationId()).toBeUndefined();

      // 3. Superseded syncSession hydration cannot resurrect signed-out user (success branch)...
      currentToken = 'tok-pending-resolve';
      const firstHydration = adapter.syncSession();
      currentUser = null;
      await adapter.syncSession();
      expect(adapter.user()).toBeNull();
      (tokenResolver as ((v: string) => void) | undefined)?.('tok-a');
      await firstHydration;
      expect(adapter.user()).toBeNull();

      // ...or transient-error branch!
      currentUser = { ...sampleUser, id: 'user_a' };
      currentToken = 'tok-pending-reject';
      const secondHydration = adapter.syncSession();
      currentUser = null;
      await adapter.syncSession();
      expect(adapter.user()).toBeNull();
      (tokenRejecter as ((e: unknown) => void) | undefined)?.(
        new RefreshError('transient error', { isTransient: true, status: 503 }),
      );
      await secondHydration;
      expect(adapter.user()).toBeNull();

      adapter.dispose();
      flushSignals();
    } finally {
      globalThis.window = prevWindow;
    }
  });

  test('stops background automatic refresh when dispose() races an in-flight refresh', async () => {
    const prevWindow = globalThis.window;
    globalThis.window = {} as Window & typeof globalThis;

    try {
      let disposeCalls = 0;
      let capturedOpts: WorkOSCreateClientOptions | undefined;

      const adapter = createWorkOSAuthKitAdapter({
        clientId: 'client_race',
        getClaimsFn: (() => ({ org_id: 'org_1' })) as any,
        createClientFn: async (_id, opts) => {
          capturedOpts = opts;
          return {
            getUser: () => sampleUser,
            getAccessToken: async () => 'jwt-1',
            dispose: () => {
              disposeCalls += 1;
            },
          } as unknown as WorkOSClient;
        },
      });

      await adapter.ready;
      expect(capturedOpts?.onBeforeAutoRefresh?.()).toBe(true);

      adapter.dispose();
      flushSignals();
      expect(disposeCalls).toBe(1);
      expect(capturedOpts?.onBeforeAutoRefresh?.()).toBe(false);

      // Simulate an in-flight refresh finishing after dispose() (which triggers `.finally()` timer re-arm).
      capturedOpts?.onRefresh?.({
        user: sampleUser,
        accessToken: 'jwt-2',
        authenticationMethod: 'RefreshToken',
      } as any);
      flushSignals();
      expect(adapter.user()).toBeNull();

      await flush();
      expect(disposeCalls).toBeGreaterThanOrEqual(2);
    } finally {
      globalThis.window = prevWindow;
    }
  });

  test('does not let a superseded getAccessToken terminal failure clear a newer org session', async () => {
    const prevWindow = globalThis.window;
    globalThis.window = {} as Window & typeof globalThis;

    try {
      let rejectOldFetch!: (err: unknown) => void;
      let capturedOpts: WorkOSCreateClientOptions | undefined;
      let fetchCount = 0;

      const adapter = createWorkOSAuthKitAdapter({
        clientId: 'client_epoch_err',
        getClaimsFn: (token: string) =>
          token === 'tok-org-b'
            ? ({ org_id: 'org_b', role: 'admin' } as any)
            : ({ org_id: 'org_a', role: 'member' } as any),
        createClientFn: async (_id, opts) => {
          capturedOpts = opts;
          return {
            getUser: () => sampleUser,
            getAccessToken: async () => {
              fetchCount += 1;
              if (fetchCount === 1) {
                return 'tok-org-a';
              }
              return await new Promise<string>((_resolve, reject) => {
                rejectOldFetch = reject;
              });
            },
            dispose: () => {},
          } as unknown as WorkOSClient;
        },
      });

      await adapter.ready;
      expect(adapter.organizationId()).toBe('org_a');

      // Start an in-flight getAccessToken() on org_a, then switch to org_b via onRefresh.
      const staleFetch = adapter.useAuth().getAccessToken();
      await flush();
      capturedOpts?.onRefresh?.({
        user: sampleUser,
        accessToken: 'tok-org-b',
        organizationId: 'org_b',
        authenticationMethod: 'RefreshToken',
      } as any);
      flushSignals();
      expect(adapter.organizationId()).toBe('org_b');

      // Old fetch rejects terminally -> must return null WITHOUT clearing org_b's newer session!
      rejectOldFetch(new LoginRequiredError('stale token revoked'));
      expect(await staleFetch).toBeNull();
      expect(adapter.user()?.id).toBe(sampleUser.id);
      expect(adapter.organizationId()).toBe('org_b');
      expect(adapter.role()).toBe('admin');

      adapter.dispose();
      flushSignals();
    } finally {
      globalThis.window = prevWindow;
    }
  });
});
