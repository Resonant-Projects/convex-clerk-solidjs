import { describe, expect, test } from 'bun:test';
import type { useAuth as clerkUseAuth } from '@resonant-projects/clerk-solidjs';
import type {
  FunctionReference,
  FunctionReference_future,
  PaginationOptions,
  PaginationResult,
} from 'convex/server';
import type { ClerkGuardCheckers, UseClerkAuth } from '../src/clerk/index.js';
import type { AuthGuardConfig } from '../src/guards/core.js';
import type {
  ConvexAuthState,
  FunctionCallArgs,
  QueryArgsInput,
  UseAuth,
} from '../src/index.js';
import type { PaginatedQueryArgs } from '../src/paginatedQuery.js';
import type {
  UseWorkOSAuth,
  WorkOSAuthKitAdapter,
} from '../src/workos/index.js';
import { createMockClerkAuth, createMockConvexClient } from './helpers.js';

type ClerkUseAuthIsCompatible = typeof clerkUseAuth extends UseClerkAuth
  ? true
  : never;

type ClerkCheckersCompatibleWithGuards =
  ClerkGuardCheckers['roleChecker'] extends NonNullable<
    AuthGuardConfig['roleChecker']
  >
    ? ClerkGuardCheckers['permissionChecker'] extends NonNullable<
        AuthGuardConfig['permissionChecker']
      >
      ? true
      : never
    : never;

type WorkOSAdapterCompatible =
  WorkOSAuthKitAdapter['useAuth'] extends UseWorkOSAuth ? true : never;

type ConvexAuthCompatibleWithGuards =
  ConvexAuthState extends ReturnType<
    NonNullable<AuthGuardConfig['useAuthState']>
  >
    ? true
    : never;

type ZeroArgMutation = FunctionReference<
  'mutation',
  'public',
  Record<string, never>,
  null
>;
type RequiredArgAction = FunctionReference_future<
  'action',
  'public',
  { prompt: string },
  string
>;
type PaginatedMsgQuery = FunctionReference<
  'query',
  'public',
  { channel: string; paginationOpts: PaginationOptions },
  PaginationResult<{ id: string }>
>;

type ZeroMutationTuple =
  FunctionCallArgs<ZeroArgMutation> extends [args?: Record<string, never>]
    ? true
    : never;
type RequiredActionTuple =
  FunctionCallArgs<RequiredArgAction> extends [args: { prompt: string }]
    ? true
    : never;
type PaginatedArgsStripped =
  PaginatedQueryArgs<PaginatedMsgQuery> extends {
    channel: string;
  }
    ? 'paginationOpts' extends keyof PaginatedQueryArgs<PaginatedMsgQuery>
      ? never
      : true
    : never;
type QueryAllowsSkip = 'skip' extends QueryArgsInput<
  RequiredArgAction extends never
    ? never
    : FunctionReference<'query', 'public', { id: string }, string>
>[0]
  ? true
  : never;

describe('compile-time and mock helper checks', () => {
  test('all cross-subpath and Convex v1.51 type contracts hold', () => {
    const checks: [
      ClerkUseAuthIsCompatible,
      ClerkCheckersCompatibleWithGuards,
      WorkOSAdapterCompatible,
      ConvexAuthCompatibleWithGuards,
      ZeroMutationTuple,
      RequiredActionTuple,
      PaginatedArgsStripped,
      QueryAllowsSkip,
    ] = [true, true, true, true, true, true, true, true];
    expect(checks).toEqual([true, true, true, true, true, true, true, true]);
  });

  test('UseAuth bridge contract accepts Accessor-based auth', () => {
    const bridge: UseAuth = () => ({
      isLoading: () => false,
      isAuthenticated: () => true,
      sessionKey: () => 'user_1:org_1',
      fetchAccessToken: async () => 'jwt',
    });
    expect(typeof bridge).toBe('function');
  });

  test('mock helpers work properly', async () => {
    const { client, calls } = createMockConvexClient();
    const auth = createMockClerkAuth({ isSignedIn: true, orgId: 'org_123' });
    expect(auth.isSignedIn).toBe(true);
    expect(auth.orgId).toBe('org_123');

    const result = await client.mutation({ name: 'test:m' } as any, { arg: 1 });
    expect(calls.mutation).toHaveLength(1);
    expect(result).toEqual({ success: true });
  });
});
