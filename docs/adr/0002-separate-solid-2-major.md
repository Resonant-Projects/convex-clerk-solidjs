# Separate Solid 2.0 Major Version

We will ship the generic wrapper, swappable **Auth Adapters**, and latest Convex updates on Solid 1.x first (`v1.x`), and then release Solid 2.0 support as a clean, Solid 2.0-only major version (`v2.x`) that drops Solid 1.x. Solid 2.0 changes JSX compilation (`@solidjs/web`), context syntax (`<Context value>`), split `createEffect(compute, apply)`, teardown (`onSettled`), error boundaries (`<Errored>`), and introduces native async reactivity, so dual-supporting both majors in one source tree would require fragile shims and prevent idiomatic Solid 2.0 query primitives.

## Considered Options

- **Dual-support Solid 1.x and 2.0 in one package**: Forces lowest-common-denominator primitives, dual JSX/test pipelines, and runtime version branching.
- **Jump straight to Solid 2.0**: Blocks existing Solid 1.x apps (and Solid 1.x **Identity Provider** SDKs) from adopting the generic wrapper, WorkOS AuthKit, Convex Auth 2.0, and latest Convex fixes immediately.

## Consequences

- The first generic v1 release uses npm `latest`. The v2 candidates use `next`. Stable v2 takes over `latest`, and v1 remains available under `v1-latest` for six months of critical fixes and security updates.
- In `v2.x`, `createQuery` integrates into Solid 2.0's native async graph (`createMemo(() => from(...))`, suspending under `<Loading>` and throwing to `<Errored>`, with no `undefined` loading state; `'skip'` resolves without suspending), while `createQueryWithStatus` stays non-suspending.
- `@solidjs/router` 2.0 still exports `useNavigate` and `useLocation` (so the thin router binding in `./guards` stays hook-based while requiring Solid 2.0 peers).
- The optional `./clerk` adapter uses Clerk SolidJS v5. The build uses `@solidjs/babel-plugin` and `@solidjs/web`. Tests use Solid 2's `flush()` to commit signal writes and cover both export conditions in clean consumers.
