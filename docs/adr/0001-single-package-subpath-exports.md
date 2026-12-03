# Single Package with Optional Subpath Exports

We will evolve `convex-clerk-solidjs` into a single generic package (`@resonant-projects/convex-solidjs`) whose root entry point is auth-free and whose **Auth Adapters** (`./clerk`, `./workos`, `./convex-auth`) and **Route Guards** (`./guards`) live on optional subpath exports with optional peer dependencies. This avoids multi-package version skew while letting consumers install Convex for SolidJS with zero identity or router dependencies.

## Considered Options

- **Multi-package monorepo (`@resonant-projects/convex-solidjs`, `-clerk`, `-workos`, `-auth`, `-guards`)**: Cleaner dependency graphs per package, but adds workspace release orchestration, cross-package peer-version alignment, and maintenance overhead disproportionate to a small wrapper library.
- **Keep `convex-clerk-solidjs` name**: Misleading once Clerk is optional and WorkOS AuthKit and Convex Auth 2.0 are first-class peers.

## Consequences

- `@resonant-projects/clerk-solidjs` moves from a required to an optional peer dependency; `convex-clerk-solidjs` will be deprecated (with a migration guide covering moved imports, removed types, and **Backend Auth State** guard behavior, optionally via a final re-export shim).
- Subpaths depend on core contexts (`ConvexClientContext`, `ConvexAuthContext`), so bundling must keep core external/shared across entry points (rather than inlining core per subpath) and emit the `solid` export condition for every JSX subpath; otherwise providers imported from `./clerk` and hooks imported from `.` will read distinct context instances.
- Packaging verification must test the built/packed output with optional peers absent and render a `./clerk` provider alongside `.` hooks and `./guards`.
