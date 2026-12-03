import type { ClerkAuth } from '../src/clerk/types.js';

export {
  createMockAuthBridge,
  createMockConvexClient,
  createMockRouterAdapter,
} from './harness/mockConvex.js';

/**
 * Create controllable mock Clerk auth values or signals.
 */
export function createMockClerkAuth(
  overrides: Partial<ClerkAuth> = {},
): ClerkAuth {
  return {
    isLoaded: true,
    isSignedIn: false,
    getToken: async () => 'mock-token',
    userId: 'user_1',
    orgId: null,
    orgRole: null,
    ...overrides,
  };
}

/**
 * Create a `useAuth` hook returning the provided `ClerkAuth` object.
 */
export function createMockUseAuth(auth: ClerkAuth) {
  return () => auth;
}
