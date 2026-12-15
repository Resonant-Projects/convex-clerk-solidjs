# @resonant-projects/convex-solidjs

[![license](https://img.shields.io/npm/l/@resonant-projects/convex-solidjs)](https://github.com/Resonant-Projects/convex-clerk-solidjs/blob/main/LICENSE)

Reactive [Convex](https://convex.dev) client bindings for [SolidJS](https://www.solidjs.com/) with zero-auth core primitives, swappable authentication (**Auth Adapters** for Clerk and WorkOS AuthKit), and optional **Route Guards**.

> Migrating from Solid 1 or from `convex-clerk-solidjs`? See [MIGRATION.md](./MIGRATION.md).

## Installation

```bash
bun add @resonant-projects/convex-solidjs@next convex "solid-js@^2.0.5" "@solidjs/web@^2.0.5"
```

Install optional peer dependencies only for the subpaths you use:

| Subpath | Purpose | Optional Peer Dependencies |
|---|---|---|
| `@resonant-projects/convex-solidjs` | Auth-free core (`ConvexProvider`, `ConvexProviderWithAuth`, data hooks, auth control flow) | None (requires `solid-js ^2.0.5`, `@solidjs/web ^2.0.5`, `convex >=1.46.0`) |
| `@resonant-projects/convex-solidjs/clerk` | Clerk **Auth Adapter** & `createClerkGuardCheckers` | `@resonant-projects/clerk-solidjs ^5.0.0-next.0` |
| `@resonant-projects/convex-solidjs/workos` | WorkOS AuthKit **Auth Adapter** & `createWorkOSAuthKitAdapter` | `@workos-inc/authkit-js ^0.20.2` |
| `@resonant-projects/convex-solidjs/guards` | **Route Guards** & navigation wired to `@solidjs/router` | `@solidjs/router ^2.0.1` |
| `@resonant-projects/convex-solidjs/guards/core` | Router-agnostic `createAuthGuard` & `createAuthNavigation` | None |
| `@resonant-projects/convex-solidjs/convex-auth` | Planned native Convex Auth 2.0 bindings over `@convex-dev/auth/browser` | `@convex-dev/auth ^2.0.0` |

v2 requires Solid 2. Solid 1 applications can install `@resonant-projects/convex-solidjs@1`. See [ADR 0002](./docs/adr/0002-separate-solid-2-major.md).

## Quick Start

### 1. Zero-Auth (`ConvexProvider`)

```tsx
import { Errored, For, Loading } from 'solid-js';
import { ConvexClient } from 'convex/browser';
import { ConvexProvider, createQuery } from '@resonant-projects/convex-solidjs';
import { api } from '../convex/_generated/api';

const convex = new ConvexClient(import.meta.env.VITE_CONVEX_URL);

function App() {
  return (
    <ConvexProvider client={convex}>
      <Errored fallback={(error) => <p>{String(error())}</p>}>
        <Loading fallback={<p>Loading tasks…</p>}>
          <TaskList />
        </Loading>
      </Errored>
    </ConvexProvider>
  );
}

function TaskList() {
  const tasks = createQuery(api.tasks.list);
  return <For each={tasks()}>{(task) => <div>{task.text}</div>}</For>;
}
```

### 2. Clerk (`./clerk`)

```tsx
import { Show } from 'solid-js';
import { ConvexClient } from 'convex/browser';
import { ClerkProvider, useAuth } from '@resonant-projects/clerk-solidjs';
import {
  Authenticated,
  AuthLoading,
  Unauthenticated,
  useConvexAuth,
} from '@resonant-projects/convex-solidjs';
import { ConvexProviderWithClerk } from '@resonant-projects/convex-solidjs/clerk';

const convex = new ConvexClient(import.meta.env.VITE_CONVEX_URL);

function SignedOutOrRejected() {
  const auth = useConvexAuth();
  return (
    <Show when={!auth.isBackendRejected} fallback={<p>Session verification failed. Please retry.</p>}>
      <p>Please sign in.</p>
    </Show>
  );
}

function App() {
  return (
    <ClerkProvider publishableKey={import.meta.env.VITE_CLERK_PUBLISHABLE_KEY}>
      <ConvexProviderWithClerk client={convex} useAuth={useAuth}>
        <AuthLoading>
          <p>Verifying session...</p>
        </AuthLoading>
        <Unauthenticated>
          <SignedOutOrRejected />
        </Unauthenticated>
        <Authenticated>
          <Dashboard />
        </Authenticated>
      </ConvexProviderWithClerk>
    </ClerkProvider>
  );
}
```

Configure Clerk with a JWT template named **`convex`** and add your Clerk Frontend API domain to `convex/auth.config.ts`.

### 3. WorkOS AuthKit (`./workos`)

```tsx
import { Show } from 'solid-js';
import { ConvexClient } from 'convex/browser';
import {
  AuthLoading,
  Authenticated,
  Unauthenticated,
  useConvexAuth,
} from '@resonant-projects/convex-solidjs';
import {
  ConvexProviderWithAuthKit,
  createWorkOSAuthKitAdapter,
} from '@resonant-projects/convex-solidjs/workos';

const convex = new ConvexClient(import.meta.env.VITE_CONVEX_URL);
const authkit = createWorkOSAuthKitAdapter({
  clientId: import.meta.env.VITE_WORKOS_CLIENT_ID,
});

function WorkOSSignedOut() {
  const auth = useConvexAuth();
  return (
    <Show
      when={!auth.isBackendRejected}
      fallback={<p>Session verification failed. Please retry.</p>}
    >
      <button type="button" onClick={() => void authkit.client()?.signIn()}>
        Sign in with WorkOS
      </button>
    </Show>
  );
}

function App() {
  return (
    <ConvexProviderWithAuthKit client={convex} useAuth={authkit.useAuth}>
      <AuthLoading>
        <p>Signing in...</p>
      </AuthLoading>
      <Unauthenticated>
        <WorkOSSignedOut />
      </Unauthenticated>
      <Authenticated>
        <Dashboard />
      </Authenticated>
    </ConvexProviderWithAuthKit>
  );
}
```

Call `authkit.syncSession()` after imperative calls like `authkit.client()?.switchToOrganization(...)` or `signOut({ navigate: false })`, and `authkit.dispose()` on teardown.

### 4. Custom Auth Bridge (`ConvexProviderWithAuth`)

Implement `UseAuth` returning reactive accessors (`isLoading`, `isAuthenticated`, `fetchAccessToken`, and optional `sessionKey` to re-authenticate on user/org switches):

```tsx
import { ConvexProviderWithAuth, type UseAuth } from '@resonant-projects/convex-solidjs';

const useCustomAuth: UseAuth = () => ({
  isLoading: () => false,
  isAuthenticated: () => Boolean(currentSession()),
  sessionKey: () => `${userId()}:${orgId()}`,
  fetchAccessToken: async ({ forceRefreshToken }) =>
    getJwt({ refresh: forceRefreshToken }),
});

<ConvexProviderWithAuth
  client={convex}
  useAuth={useCustomAuth}
  onAuthError={(err) => console.error('Token fetch error', err)}
>
  {children}
</ConvexProviderWithAuth>;
```

`ConvexProviderWithAuth` validates **Backend Auth State** on Convex, isolates stale callbacks/fetches via a generation guard, forces a token refresh on the first fetch after a **Session Key** change, and runs bounded retries (up to 3) on `online` / visible `visibilitychange` after transient fetch failures.

## Data Hooks

- **`createQuery(query, args?)`**: Reactive accessor backed by Solid 2 async reactivity. Read it under `<Loading>` and `<Errored>`. It deduplicates equal args, uses an available cache entry on the first read, and returns `undefined` for `'skip'` or a disabled client. Solid can retain the previous result while new args load. Use `<Loading on={id()}>` for a record view that should return to its loading fallback when its ID changes.
- **`createQueryWithStatus(query, args?)`**: Non-throwing `{ data, error, isLoading, isError, isSkipped, status }` (`'loading' | 'success' | 'error' | 'skipped'`). On an argument change it clears the previous result as Solid applies the change. A successful `null` can mean a missing record. To also call `ConvexClient.query()` while the watch is waiting for its first result, pass `{ initialQuery: true }` as the third argument. See [the migration guide](./MIGRATION.md) for request cleanup and precedence.
- **`createPaginatedQuery(query, args, { initialNumItems })`** (`@experimental`): Backed by `ConvexClient.onPaginatedUpdate_experimental`. Excludes `paginationOpts` from caller `args`, tracks `{ results, status, isLoading, error, isError, isSkipped, loadMore }`, and guards stale `loadMore` calls. Note: upstream shares pagination state (`id: -1`) across identical `(query, args, initialNumItems)` subscriptions.
- **`createMutation(mutation)`** / **`createAction(action)`**: Typed callers using Convex's `OptionalRestArgs` so required arguments are enforced at compile time and zero-arg functions accept empty calls. Mutation optimistic updates are omitted by design on `ConvexClient` ([ADR 0003](./docs/adr/0003-convex-client-over-base-client.md)).
- **`createConnectionState()`**: Reactive `Accessor<ConnectionState>` with an SSR-safe disconnected snapshot when `client.disabled` is true.

## Route Guards (`./guards` and `./guards/core`)

**Route Guards** default to **Backend Auth State** (`useConvexAuth()`) rather than trusting client identity state alone ([ADR 0005](./docs/adr/0005-guards-default-to-backend-auth-state.md)), and prevent redirect loops via a distinct `backend_rejected` status (never auto-redirecting to `/sign-in` while the **Identity Provider** still reports signed-in).

```tsx
import { Show } from 'solid-js';
import { useAuth } from '@resonant-projects/clerk-solidjs';
import { createClerkGuardCheckers } from '@resonant-projects/convex-solidjs/clerk';
import { useAuthGuard } from '@resonant-projects/convex-solidjs/guards';

function AdminPage() {
  const clerk = useAuth();
  const { roleChecker, permissionChecker } = createClerkGuardCheckers(clerk);

  const guard = useAuthGuard({
    requireRoles: ['org:admin'],
    roleChecker,
    requirePermissions: ['org:billing:manage'],
    permissionChecker,
  });

  return (
    <Show when={!guard.isLoading()} fallback={<Spinner />}>
      <Show when={!guard.isBackendRejected()} fallback={<p>Backend auth failed.</p>}>
        <Show when={guard.isAuthorized()} fallback={<p>Unauthorized</p>}>
          <AdminPanel />
        </Show>
      </Show>
    </Show>
  );
}
```

For non-`@solidjs/router` apps (such as TanStack Router), import `createAuthGuard`, `createAuthNavigation`, and `toSafeRedirectPath` from `@resonant-projects/convex-solidjs/guards/core` and pass a `GuardRouterAdapter` (`{ navigate, getCurrentPath, getSearch? }`).

## Contributing & Architecture Docs

- Run full local checks with `bun run check` (`lint`, `format:check`, `typecheck`, `test`, `build`).
- Run `bun run check:file-tokens` to check staged files against the 5,000-token (20,000-byte) limit.
- Domain vocabulary lives in [GLOSSARY.md](./GLOSSARY.md) and architecture decisions live in [docs/adr/](./docs/adr/).

## License

[MIT](./LICENSE)

## Releases

Tag `v1.0.0` after the release checks pass to publish the first generic package
on npm `latest`. The tag must match `package.json`. The release workflow installs
and tests the tarball in clean consumers, then publishes that same tarball.

Configure the repository secret `NPM_TOKEN`
for the publish step. If the workflow needs a fix before publication, confirm
the version is absent from npm, then run Release from `main` with the existing
tag as input. This reruns the checks on the tagged source without moving the tag.

Prerelease versions publish to npm `next` and appear as prereleases on GitHub.
Publish v1 before the first v2 candidate so npm `latest` stays on v1 during
candidate testing. When v2 becomes stable, retain the last stable v1 under
`v1-latest`. Subsequent v1 maintenance releases update that tag and leave the
GitHub latest release on v2. Critical fixes and security updates for v1 continue
for six months after stable v2 ships.

## Local verification

The frozen install includes Clerk v5 for the SDK compatibility tests. Clerk
remains an optional peer for consumers. The packed consumer tests also check
that the core works without any auth SDK.

```bash
bun install --frozen-lockfile
bun run check
```

To test an unpublished Clerk build, install its tarball after the frozen install
and pass the same archive to the packed consumer tests.

```bash
bun add --no-save /path/to/clerk-solidjs.tgz
CLERK_SOLIDJS_PACKAGE=/path/to/clerk-solidjs.tgz bun run check
```
