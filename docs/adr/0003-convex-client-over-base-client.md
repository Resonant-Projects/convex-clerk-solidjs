# Build on ConvexClient Rather Than BaseConvexClient

We will build the SolidJS wrapper directly on `convex/browser`'s `ConvexClient` instead of implementing a custom `ConvexSolidClient` around `BaseConvexClient`. Consumers construct and pass the official `ConvexClient` directly, keeping our sync, reconnection, and authentication surface minimal and aligned with upstream Convex releases.

## Considered Options

- **Custom `ConvexSolidClient` wrapping `BaseConvexClient` (like `ConvexReactClient`)**: Gives full local-store control and direct access to low-level hooks (such as `isRefreshing`), but requires re-implementing `ConvexClient`'s lifecycle and tracking lower-level internal APIs.

## Consequences

- `ConvexClient` does not expose `clearAuth()` (and `BaseConvexClient.clearAuth()` does not cancel in-flight fetches or refresh timers), so sign-out and teardown must continue calling `client.setAuth(async () => null, () => {})` behind a single internal helper to reset `AuthenticationManager` cleanly.
- Mutation optimistic updates are intentionally omitted from initial v1 scope because `ConvexClient`'s class documentation disclaims them even though `ConvexClient.mutation()` currently forwards `MutationOptions { optimisticUpdate }`; adding them later can be an additive option rather than a client redesign once verified end to end.
- `ConvexClient` throws from `connectionState()`, `query()`, `mutation()`, and `action()` when `client.disabled` is true (e.g. SSR), so wrappers like `createConnectionState` must guard `client.disabled` explicitly.
- Because `ConvexClient` has private fields, internal helper types (or narrowed client interfaces) may still be used in tests while keeping `ConvexClient` as the public contract.
