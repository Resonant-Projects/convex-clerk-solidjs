# Migrating to Convex SolidJS v2

Install Solid 2, `@solidjs/web`, and Convex SolidJS v2 together. Keep the same
package subpaths. If you use the Clerk adapter, install Clerk SolidJS v5.
If you use `/guards`, install Solid Router 2. The generic bindings and
`/guards/core` also work in applications that use a different router.

## Choose how each view loads data

`createQuery` now participates in Solid's async graph. Place its reads under
`<Loading>` and `<Errored>`. A pending query suspends the initial view. Solid
can keep the previous result visible while new arguments load. Set the
`on` prop on `<Loading>` to track the record ID if the view should show the
fallback after an ID change.

```tsx
<Errored fallback={(error) => <p>{String(error())}</p>}>
  <Loading fallback={<p>Loading record…</p>} on={recordId()}>
    <Record id={recordId()} />
  </Loading>
</Errored>
```

Use `createQueryWithStatus` when a view already renders its own loading or error
state, or when result changes should clear the previous record as Solid applies
the argument change. Read `status()`, `isLoading()`, `isSkipped()`, `data()`, and
`error()` as before. A successful `null` result is distinct from an error.
An explicit `'skip'` starts no subscription and a plain query returns `undefined`
immediately. For a dependent status query, read the upstream status accessors
to choose when to subscribe.

Both APIs use the Convex watch's cached snapshot and first live message for the
initial result. Pending watches unsubscribe on argument changes and disposal.

To preserve a view that calls `ConvexClient.query()` alongside its live watch,
pass `createQueryWithStatus(query, args, { initialQuery: true })`. Use
`undefined` for the args of a zero-argument query. The binding makes the
one-shot call only if the watch has yet to return data or an error. A skipped
query starts neither operation.

The Convex browser client reads its cache or adds a temporary subscription
for the same query and arguments. Both subscriptions can share one backend
result, so this option cannot recover from a stalled connection. If the
promise settles first, it supplies the initial value or error. Live updates
take precedence. The SDK gives `query()` no cancellation handle. On an
argument change or disposal, the binding unsubscribes its live watch and
ignores obsolete promise replies.

After writing a Solid 2 signal, tests can use `flush()` to apply scheduled
updates. Promise-based results still need time to settle.

## Maintain a Solid 1 application

Pin `@resonant-projects/convex-solidjs@1`. When v2 reaches stable, the last
stable v1 release remains available under `v1-latest`. Critical fixes and
security updates continue for six months.

## Migrating from `convex-clerk-solidjs` (`0.x`) to `@resonant-projects/convex-solidjs` (`1.0.0`)

`convex-clerk-solidjs` has evolved into `@resonant-projects/convex-solidjs` — an auth-agnostic Convex wrapper for SolidJS with optional **Auth Adapters** (`./clerk`, `./workos`) and decoupled **Route Guards** (`./guards`, `./guards/core`).

`convex-clerk-solidjs` (`0.1.x`) is deprecated in favor of `@resonant-projects/convex-solidjs`.

## 1. Update Package Imports

| `convex-clerk-solidjs` (`0.1.x`) | `@resonant-projects/convex-solidjs` (`1.0.0`) |
|---|---|
| `import { ConvexProviderWithClerk } from 'convex-clerk-solidjs'` | `import { ConvexProviderWithClerk } from '@resonant-projects/convex-solidjs/clerk'` |
| `import type { ClerkAuth, UseClerkAuth } from 'convex-clerk-solidjs'` | `import type { ClerkAuth, UseClerkAuth } from '@resonant-projects/convex-solidjs/clerk'` |
| `import { createQuery, createMutation, ... } from 'convex-clerk-solidjs'` | `import { createQuery, createMutation, ... } from '@resonant-projects/convex-solidjs'` |
| `import { useAuthGuard, useRequireRole, ... } from 'convex-clerk-solidjs/guards'` | `import { useAuthGuard, useRequireRole, ... } from '@resonant-projects/convex-solidjs/guards'` |
| *(new)* router-free guards | `import { createAuthGuard, createAuthNavigation } from '@resonant-projects/convex-solidjs/guards/core'` |

## 2. Convex Peer Dependency Raised to `>=1.46.0`

- Update `convex` to `>=1.46.0` (tested against `1.51.x`) to support `connectionState()`, `subscribeToConnectionState()`, `FunctionReference_future`, and `onPaginatedUpdate_experimental`.
- `IConvexClient` has been removed from public exports; public provider and hook APIs type directly against `ConvexClient` from `convex/browser`.

## 3. Data Hook Behavior & Typing Changes

- **Reactive `args` & `'skip'`**: `createQuery` and `createQueryWithStatus` now re-subscribe whenever reactive getter args change, deduplicate structurally equal args via `convexToJson`, reset to `undefined` while switching, and support `'skip'`.
- **Error throwing in `createQuery`**: `createQuery` now throws query errors when read (for `<ErrorBoundary>`). Use `createQueryWithStatus` if you want non-throwing `{ data, error, isLoading, isError, isSkipped, status }`.
- **Required arguments enforced**: `createQuery`, `createMutation`, and `createAction` use Convex's `OptionalRestArgs` semantics — omitting required args is now a TypeScript error. Zero-arg functions still accept empty calls.

## 4. `useConvexAuth` & Provider Changes

- `<ConvexProvider>` is available on the root entry point for unauthenticated apps (`useConvexAuth()` safely returns `{ isLoading: false, isAuthenticated: false, isBackendRejected: false }`).
- `ConvexAuthState` now includes `readonly isBackendRejected: boolean`, which is `true` when the **Identity Provider** says signed in but Convex rejected or failed to verify a token.
- `ConvexProviderWithClerk` now includes Clerk's `userId`, `orgId`, and `orgRole` in the **Session Key** and accepts an optional `onAuthError` observer.

## 5. Decoupled Route Guards (`./guards`)

- **Defaults to Backend Auth State**: `useAuthGuard` and `useAuthNavigation` now read `useConvexAuth()` by default instead of calling Clerk's `useAuth()` directly. Routes remain in `isLoading()` until Convex verifies the token. Pass `useAuthState` to restore immediate client-side gating if needed.
- **Explicit Role & Permission Checkers**: `requireRoles` and `requirePermissions` no longer assume Clerk. Pass `roleChecker` and `permissionChecker` (or generate them from Clerk with `createClerkGuardCheckers`):

```tsx
import { useAuth } from '@resonant-projects/clerk-solidjs';
import { createClerkGuardCheckers } from '@resonant-projects/convex-solidjs/clerk';
import { useAuthGuard, useRequireRole } from '@resonant-projects/convex-solidjs/guards';

const clerk = useAuth();
const { roleChecker } = createClerkGuardCheckers(clerk);

// Use either useAuthGuard(...) or convenience helpers like useRequireRole(...) per route — not both on the same route:
useAuthGuard({ requireRoles: ['org:admin'], roleChecker });
// Or equivalently:
// useRequireRole('org:admin', roleChecker);
```

- **No Redirect Loop on Backend Rejection**: When `isBackendRejected` is true, `useAuthGuard` enters `status: 'backend_rejected'` and invokes `onBackendRejected` instead of bouncing to `/sign-in`.
