# Changelog

## 2.0.0

- Use Solid 2.0.5 or later in the 2.x series with the matching `@solidjs/web` runtime. The Clerk adapter requires Clerk SolidJS v5. The router integration requires Solid Router v2. Both integrations remain optional.
- `createQuery` now suspends on the first pending result and can keep the committed value while new arguments load. Use `createQueryWithStatus` for explicit loading and error states.
- Pass `{ initialQuery: true }` to `createQueryWithStatus` to request an initial read when the live watch has no cached result. A live result takes precedence over a late reply. See [the migration guide](./MIGRATION.md).

## 1.0.0

The generic Solid 1 package separates the core bindings, Clerk and WorkOS adapters, and route guards. Solid 1 applications can follow the `v1-latest` maintenance tag.

### Breaking

- Clerk peer dependency is now `@resonant-projects/clerk-solidjs` `^4.3.6` (replaces `clerk-solidjs`), which pulls the patched `@clerk/shared` 4.44.x (GHSA-vqx2-fgx2-5wq9 / CVE-2026-41248). Update imports of `ClerkProvider`/`useAuth`.
- Peer ranges: `solid-js` `^1.9.8`; optional `@solidjs/router` `>=0.16 <2`.
- Type declarations moved to `dist/types/` (resolved through `exports`).

### Fixed

- `useConvexAuth()` now updates reactively; it previously stayed at its initial `isLoading: true` state.
- A rejected Clerk `getToken()` now fails closed (`null` token) instead of escaping to Convex.
- `ClerkAuth.orgId`/`orgRole` accept Clerk's `Accessor<string | null | undefined>`, so `useAuth` from `@resonant-projects/clerk-solidjs` type-checks as the `useAuth` prop.
- `redirectAfterAuth` ignores non-app-relative `redirectTo` values (open-redirect hardening).

### Changed

- `ConvexProviderWithClerk` throws at mount when `client` or `useAuth` is missing or invalid.
- Guards use Clerk's typed `has()` instead of an `any` cast.

## 0.1.0

Initial release.

- `ConvexProviderWithClerk` — SolidJS provider that bridges Clerk auth with Convex
- `useConvexClient` — access the Convex client from context
- `useConvexAuth` — reactive auth state (isLoading, isAuthenticated)
- `createQuery` — reactive query subscription via SolidJS `from()`
- `createQueryWithStatus` — query with data/error/isLoading/isError signals
- `createMutation` — mutation caller bound to Convex client
- `createAction` — action caller bound to Convex client
- `useAuthGuard` — configurable auth/role/permission/feature guard (guards sub-module)
- `useAuthNavigation` — auth-aware navigation helpers (guards sub-module)
- `FeatureChecker` — generic callback interface for custom feature gating
- Convenience hooks: `useRequireAuth`, `useRequireRole`, `useRequirePermission`, `useRequireFeature`
