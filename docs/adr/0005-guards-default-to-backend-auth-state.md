# Route Guards Default to Backend Auth State

Decoupled `./guards` will gate `requireAuth` on **Backend Auth State** (`useConvexAuth()`) by default, rather than reading an **Identity Provider**'s client-side sign-in state directly as the original Clerk-coupled guards did. Waiting for Convex to verify the token prevents guarded views (which callers mount only once authorized) from firing authenticated Convex queries before the deployment has accepted the session.

## Considered Options

- **Keep reading the Identity Provider directly**: Faster initial navigation before the WebSocket token round-trip finishes, but allows guarded views to render while Convex still treats the client as unauthenticated and couples `./guards` to a specific **Identity Provider** hook.

## Consequences

- Protected routes remain in the `loading` guard state until Convex confirms the token via `setAuth`; callers must conditionally render protected children on `isAuthorized()` rather than mounting them unconditionally beside the guard.
- **Redirect-loop safeguard**: If an **Identity Provider** reports signed-in while **Backend Auth State** rejects the token (e.g. misconfigured JWT issuer or template), auto-redirecting to `/sign-in` would bounce indefinitely. Guards must surface a distinct non-redirecting failure outcome for backend rejection (or avoid auto-redirecting when the **Identity Provider** is signed in) instead of looping.
- `useAuthNavigation().isAuthenticated` must read the same auth source as `useAuthGuard` and route through the router adapter rather than `window.location` directly.
- Routes that explicitly want immediate client-side gating can pass a custom auth-state override to the guard config.
- **Route Guards** remain a client-side navigation policy only; Convex backend functions remain responsible for real authorization.
