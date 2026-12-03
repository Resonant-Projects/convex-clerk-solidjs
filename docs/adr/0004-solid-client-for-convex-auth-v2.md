# SolidJS Bindings for Convex Auth 2.0 Built on `@convex-dev/auth/browser`

In Phase 2, `./convex-auth` will wrap `@convex-dev/auth/browser`'s framework-agnostic `AuthClient`, `TokenStorage`, `defaultStorage()`, and `InMemoryStorage` in thin SolidJS bindings (`<ConvexAuthProvider>`, `useAuthActions`, `useAuthToken`), rather than re-implementing token storage, cross-tab synchronization, or mutex coordination from scratch. Although `@convex-dev/auth` v2's official UI bindings (`@convex-dev/auth/react` and `@convex-dev/auth/methods/*/react`) are React-only, its browser core already encapsulates storage namespacing, cross-tab refresh coordination, and ambient callback handling.

## Considered Options

- **Re-implement Convex Auth 2.0's browser token protocol from scratch**: Duplicates `AuthClient`'s storage keys, cross-tab locks, and refresh-rotation state machine, creating protocol drift against upstream `@convex-dev/auth`.
- **Leave Convex Auth 2.0 out of the package**: Forces every SolidJS consumer to wire `AuthClient`, a separate HTTP refresh transport, and Solid signals manually.

## Consequences

- Refresh and sign-out calls must use a separate `ConvexHttpClient` rather than the WebSocket `ConvexClient` (whose socket is paused while fetching tokens, which would deadlock handshake refresh); because `ConvexClient` exposes no `.url` getter, `<ConvexAuthProvider>` must accept the deployment `url` and explicit backend `api` function references (`refreshSession`, `signOut`, `isAuthenticated`).
- Upstream `useAuthActions()` exposes `{ setSession, signOut }` (not a generic `signIn`); per-method sign-in helpers live under `@convex-dev/auth/methods/*/react` (React-only), and `oauth()` is currently only exported through `methods/oauth/react` despite being React-free in source — Phase 2 must resolve how Solid obtains or re-implements `oauth()` against `AmbientSignInClient` (with `convexAuthCode`/`convexAuthError` and `ambientSignIns.replaceUrl`) and which auth methods get first-class Solid helpers.
- `@convex-dev/auth` v2 peers `convex ^1.48.0` (above core's `>=1.46.0` floor), and falling back to `InMemoryStorage` in restricted environments drops pending OAuth state across full-page redirects.
- Server-side session revocation and token refresh stay distinct from deferred SolidStart server-loader / SSR hydration work.
