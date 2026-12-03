# Migrating from `convex-clerk-solidjs` (`0.x`) to `@resonant-projects/convex-solidjs` (`1.0.0`)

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
