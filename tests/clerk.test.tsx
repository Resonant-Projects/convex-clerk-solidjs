import { mount } from './harness/mount.js';
import { describe, expect, test } from 'bun:test';
import type { useAuth as clerkUseAuth } from '@resonant-projects/clerk-solidjs';
import { createRoot, createSignal, flush as flushSignals } from 'solid-js';
import {
  ConvexProviderWithClerk,
  type ClerkAuth,
  type UseClerkAuth,
  createClerkGuardCheckers,
} from '../src/clerk/index.js';
import { useConvexAuth } from '../src/index.js';
import type { ConvexAuthState } from '../src/types.js';
import { createMockClerkAuth, createMockConvexClient } from './helpers.js';

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

type ClerkUseAuthSatisfiesContract = typeof clerkUseAuth extends UseClerkAuth
  ? true
  : never;

describe('./clerk adapter', () => {
  test('compile-time compatibility with @resonant-projects/clerk-solidjs useAuth', () => {
    const ok: ClerkUseAuthSatisfiesContract = true;
    expect(ok).toBe(true);
  });

  test('throws loudly if useAuth is not a function', () => {
    const { client } = createMockConvexClient();
    expect(() =>
      createRoot(dispose => {
        const props: any = { client, useAuth: null };
        mount(() => (
          <ConvexProviderWithClerk {...props}>{null}</ConvexProviderWithClerk>
        ));
        dispose();
      }),
    ).toThrow(
      /ConvexProviderWithClerk: `useAuth` must be Clerk's useAuth hook/,
    );
  });

  test('bridges Clerk convex JWT template, skipCache, raw/accessor fields, and user/org/role Session Key switches', async () => {
    const { client, calls } = createMockConvexClient();
    const [isLoaded, setIsLoaded] = createSignal(false);
    const [isSignedIn, setIsSignedIn] = createSignal<boolean | undefined>(true);
    const [orgId, setOrgId] = createSignal<string | null>('org_1');
    const [orgRole, setOrgRole] = createSignal<string | null>('org:member');
    const tokenCalls: Array<{ template?: string; skipCache?: boolean }> = [];

    const clerkAuth: ClerkAuth = {
      isLoaded,
      isSignedIn,
      userId: 'user_1',
      orgId,
      orgRole,
      getToken: async opts => {
        tokenCalls.push(opts);
        return `jwt-${orgId()}-${orgRole()}`;
      },
    };

    let convexAuth!: ConvexAuthState;
    const Probe = () => {
      convexAuth = useConvexAuth();
      return null;
    };

    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProviderWithClerk client={client} useAuth={() => clerkAuth}>
          <Probe />
        </ConvexProviderWithClerk>
      ));
      return dispose;
    });

    expect(calls.setAuth).toHaveLength(0);
    expect(convexAuth.isLoading).toBe(true);

    setIsLoaded(true);
    await flush();
    expect(calls.setAuth).toHaveLength(1);
    expect(
      await calls.setAuth[0]!.fetchToken({ forceRefreshToken: false }),
    ).toBe('jwt-org_1-org:member');
    expect(tokenCalls[0]).toEqual({ template: 'convex', skipCache: false });

    calls.setAuth[0]!.onChange(true);
    flushSignals();
    expect(convexAuth.isAuthenticated).toBe(true);

    // Organization role switch re-runs setAuth, resets Backend Auth State to loading, and forces skipCache on first fetch.
    setOrgRole('org:admin');
    await flush();
    expect(convexAuth.isLoading).toBe(true);
    expect(calls.setAuth).toHaveLength(2);
    expect(
      await calls.setAuth[1]!.fetchToken({ forceRefreshToken: false }),
    ).toBe('jwt-org_1-org:admin');
    expect(tokenCalls[1]).toEqual({ template: 'convex', skipCache: true });

    // Sign out
    setOrgId(null);
    setIsSignedIn(false);
    flushSignals();
    await flush();
    expect(calls.setAuth).toHaveLength(3);
    expect(
      await calls.setAuth[2]!.fetchToken({ forceRefreshToken: false }),
    ).toBeNull();

    dispose();
  });

  test('forwards getToken failures to onAuthError and fails closed', async () => {
    const { client, calls } = createMockConvexClient();
    const observed: unknown[] = [];
    const auth = createMockClerkAuth({
      isSignedIn: true,
      getToken: async () => {
        throw new Error('clerk down');
      },
    });

    const dispose = createRoot(dispose => {
      mount(() => (
        <ConvexProviderWithClerk
          client={client}
          useAuth={() => auth}
          onAuthError={e => observed.push(e)}
        >
          {null}
        </ConvexProviderWithClerk>
      ));
      return dispose;
    });

    expect(
      await calls.setAuth[0]!.fetchToken({ forceRefreshToken: false }),
    ).toBeNull();
    expect(observed).toHaveLength(1);
    dispose();
  });

  test('createClerkGuardCheckers supports loading, any-of roles/permissions, and missing has()', () => {
    const [loaded, setLoaded] = createSignal(false);
    let grants: Array<{ role?: string; permission?: string }> = [];

    const auth: ClerkAuth = {
      isLoaded: loaded,
      isSignedIn: true,
      getToken: async () => 'jwt',
      has: params =>
        grants.some(
          g =>
            ('role' in params && g.role === params.role) ||
            ('permission' in params && g.permission === params.permission),
        ),
    };

    const checkers = createClerkGuardCheckers(() => auth);

    expect(checkers.roleChecker(['org:admin'])).toEqual({
      isLoading: true,
      hasAccess: false,
      reason: 'Auth not loaded',
    });

    setLoaded(true);
    flushSignals();
    expect(checkers.roleChecker(['org:admin'])).toEqual({
      isLoading: false,
      hasAccess: false,
      reason: 'Missing required role(s)',
    });

    grants = [{ role: 'org:member' }, { permission: 'org:billing:manage' }];
    // Any-of semantics match Clerk's existing behavior
    expect(checkers.roleChecker(['org:admin', 'org:member'])).toEqual({
      isLoading: false,
      hasAccess: true,
    });
    expect(checkers.permissionChecker(['org:billing:manage'])).toEqual({
      isLoading: false,
      hasAccess: true,
    });
    expect(checkers.permissionChecker(['org:audit:read'])).toEqual({
      isLoading: false,
      hasAccess: false,
      reason: 'Missing required permission(s)',
    });

    const noHasCheckers = createClerkGuardCheckers(createMockClerkAuth());
    expect(noHasCheckers.roleChecker(['org:admin']).hasAccess).toBe(false);
  });
});
