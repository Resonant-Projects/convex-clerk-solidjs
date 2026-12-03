import { describe, expect, test } from 'bun:test';

describe('main entry exports (.)', () => {
  test('exports auth-free core symbols', async () => {
    const mod = await import('../src/index.js');

    // Providers
    expect(typeof mod.ConvexProvider).toBe('function');
    expect(typeof mod.ConvexProviderWithAuth).toBe('function');

    // Control-flow components
    expect(typeof mod.Authenticated).toBe('function');
    expect(typeof mod.Unauthenticated).toBe('function');
    expect(typeof mod.AuthLoading).toBe('function');

    // Client and auth hooks
    expect(typeof mod.useConvexClient).toBe('function');
    expect(typeof mod.useConvexAuth).toBe('function');

    // Data hooks
    expect(typeof mod.createQuery).toBe('function');
    expect(typeof mod.createQueryWithStatus).toBe('function');
    expect(typeof mod.createPaginatedQuery).toBe('function');
    expect(typeof mod.createConnectionState).toBe('function');
    expect(typeof mod.createMutation).toBe('function');
    expect(typeof mod.createAction).toBe('function');

    // Utilities
    expect(typeof mod.safeAuthAccess).toBe('function');
    expect(typeof mod.isFunction).toBe('function');
  });

  test('root entry does not export Clerk, WorkOS, or router-dependent code', async () => {
    const mod = await import('../src/index.js');
    expect((mod as any).ConvexProviderWithClerk).toBeUndefined();
    expect((mod as any).ConvexProviderWithAuthKit).toBeUndefined();
    expect((mod as any).useAuthGuard).toBeUndefined();
    expect((mod as any).useAuthNavigation).toBeUndefined();

    const rootSource = await Bun.file('./src/index.tsx').text();
    const providerSource = await Bun.file('./src/provider.tsx').text();
    expect(rootSource).not.toContain('clerk');
    expect(rootSource).not.toContain('workos');
    expect(providerSource).not.toContain('clerk-solidjs');
    expect(providerSource).not.toContain('authkit-js');
    expect(providerSource).not.toContain('@solidjs/router');
  });
});

describe('subpath exports (./clerk, ./workos, ./guards, ./guards/core)', () => {
  test('./clerk exports Clerk adapter and guard checkers', async () => {
    const clerk = await import('../src/clerk/index.js');
    expect(typeof clerk.ConvexProviderWithClerk).toBe('function');
    expect(typeof clerk.createClerkGuardCheckers).toBe('function');
  });

  test('./workos exports AuthKit adapter and provider', async () => {
    const workos = await import('../src/workos/index.js');
    expect(typeof workos.ConvexProviderWithAuthKit).toBe('function');
    expect(typeof workos.createWorkOSAuthKitAdapter).toBe('function');
  });

  test('./guards/core exports router-agnostic guard primitives without @solidjs/router', async () => {
    const core = await import('../src/guards/core.js');
    expect(typeof core.createAuthGuard).toBe('function');
    expect(typeof core.createAuthNavigation).toBe('function');
    expect(typeof core.toSafeRedirectPath).toBe('function');
    expect((core as any).useAuthGuard).toBeUndefined();
  });

  test('./guards barrel re-exports core + router hooks', async () => {
    const src = await Bun.file('./src/guards/index.ts').text();
    expect(src).toContain('./core.js');
    expect(src).toContain('useAuthGuard');
    expect(src).toContain('useRequireAuth');
    expect(src).toContain('useRequireRole');
    expect(src).toContain('useRequirePermission');
    expect(src).toContain('useRequireFeature');
    expect(src).toContain('useAuthNavigation');
  });
});

describe('no telemetry or app-specific types in source', () => {
  test('data modules have no telemetry imports', async () => {
    for (const file of [
      './src/query.ts',
      './src/paginatedQuery.ts',
      './src/connection.ts',
      './src/mutation.ts',
      './src/action.ts',
    ]) {
      const src = await Bun.file(file).text();
      expect(src).not.toContain('createSpan');
      expect(src).not.toContain('getTraceContext');
      expect(src).not.toContain('PostHog');
      expect(src).not.toContain('logErrorUnified');
    }
  });
});
