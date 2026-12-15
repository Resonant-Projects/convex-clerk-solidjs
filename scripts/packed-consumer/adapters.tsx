import { spyOn, test } from "bun:test";
import assert from "node:assert/strict";
import { useConvexClient } from "@resonant-projects/convex-solidjs";
import { ConvexProviderWithClerk } from "@resonant-projects/convex-solidjs/clerk";
import {
  useAuthGuard,
  useAuthNavigation,
} from "@resonant-projects/convex-solidjs/guards";
import {
  ConvexProviderWithAuthKit,
  createWorkOSAuthKitAdapter,
} from "@resonant-projects/convex-solidjs/workos";
import type { useAuth } from "@resonant-projects/clerk-solidjs";
import { ConvexClient } from "convex/browser";
import { render } from "@solidjs/web";

test("renders packed adapters exports", async () => {
  const clerkProviderAcceptsUseAuth: typeof useAuth extends Parameters<
    typeof ConvexProviderWithClerk
  >[0]["useAuth"]
    ? true
    : false = true;
  assert.ok(clerkProviderAcceptsUseAuth);
  assert.equal(typeof createWorkOSAuthKitAdapter, "function");
  assert.equal(typeof useAuthGuard, "function");
  assert.equal(typeof useAuthNavigation, "function");

  for (const subpath of ["clerk", "workos"]) {
    const entry = import.meta.resolve(
      `@resonant-projects/convex-solidjs/${subpath}`,
    );
    assert.ok(entry.endsWith(`/index.${process.env.PACKED_ENTRY_EXTENSION}`));
  }

  const client = new ConvexClient("https://example.invalid", {
    disabled: true,
  });
  function Child() {
    assert.equal(useConvexClient(), client);
    return <span>adapter rendered</span>;
  }

  for (const App of [
    () => (
      <ConvexProviderWithClerk
        client={client}
        useAuth={() => ({
          isLoaded: true,
          isSignedIn: false,
          getToken: async () => null,
        })}
      >
        <Child />
      </ConvexProviderWithClerk>
    ),
    () => (
      <ConvexProviderWithAuthKit
        client={client}
        useAuth={() => ({
          isLoading: () => false,
          user: () => null,
          getAccessToken: async () => null,
        })}
      >
        <Child />
      </ConvexProviderWithAuthKit>
    ),
  ]) {
    const dispose = render(App, document.body);
    assert.equal(document.body.textContent, "adapter rendered");
    dispose();
  }
  await client.close();
});

test("router guards redirect a real Solid Router session", async () => {
  const { createRouter, memoryHistory, useLocation } = await import(
    "@solidjs/router"
  );
  function PrivateRoute() {
    const guard = useAuthGuard({
      useAuthState: () => ({ isLoading: false, isAuthenticated: false }),
    });
    return <p>{guard.isUnauthorized() ? "Denied" : "Private"}</p>;
  }
  function SignInRoute() {
    const location = useLocation();
    return <p>{new URLSearchParams(location.search).get("redirectTo")}</p>;
  }
  const Router = createRouter({
    history: memoryHistory("/private?tab=2"),
    routes: [
      { path: "/private", component: PrivateRoute },
      { path: "/sign-in", component: SignInRoute },
    ],
  });
  const dispose = render(() => <Router />, document.body);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(document.body.textContent, "/private?tab=2");
  dispose();
});

test("real Clerk useAuth supplies a Convex template token and forced refresh", async () => {
  using warnings = spyOn(console, "warn");
  const { ClerkProvider, useAuth } = await import(
    "@resonant-projects/clerk-solidjs"
  );
  const { useConvexAuth, Authenticated } = await import(
    "@resonant-projects/convex-solidjs"
  );
  const { flush } = await import("solid-js");
  const tokenCalls: Array<{ template?: string; skipCache?: boolean }> = [];
  const user = { id: "user_test", organizationMemberships: [] };
  const session = {
    id: "sess_test",
    status: "active",
    user,
    lastActiveToken: { jwt: { claims: { sid: "sess_test" } } },
    getToken: async (options: { template?: string; skipCache?: boolean }) => {
      tokenCalls.push(options);
      return "offline-token";
    },
  };
  const resources = {
    client: { sessions: [], signedInSessions: [] },
    user,
    session,
    organization: null,
  };
  const listeners = new Set<(state: typeof resources) => void>();
  const clerk = {
    ...resources,
    loaded: true,
    async load() {},
    addListener(listener: (state: typeof resources) => void) {
      listeners.add(listener);
      listener(resources);
      return () => listeners.delete(listener);
    },
    __internal_updateProps() {},
  };
  const authCalls: Array<Parameters<ConvexClient["setAuth"]>> = [];
  let initialToken:
    | ReturnType<Parameters<ConvexClient["setAuth"]>[0]>
    | undefined;
  const client = {
    setAuth(...args: Parameters<ConvexClient["setAuth"]>) {
      authCalls.push(args);
      if (authCalls.length === 1) {
        initialToken = args[0]({ forceRefreshToken: false });
      }
    },
    onUpdate() {
      throw new Error("Unexpected query subscription");
    },
  } as unknown as ConvexClient;

  function Result() {
    const auth = useConvexAuth();
    return (
      <>
        <p>{auth.isLoading ? "Verifying" : "Ready"}</p>
        <Authenticated>
          <p>Authenticated</p>
        </Authenticated>
      </>
    );
  }
  const dispose = render(
    () => (
      <ClerkProvider
        publishableKey="pk_test_Y2xlcmsuZXhhbXBsZS5jb20k"
        Clerk={
          clerk as unknown as NonNullable<
            Parameters<typeof ClerkProvider>[0]["Clerk"]
          >
        }
      >
        <ConvexProviderWithClerk client={client} useAuth={useAuth}>
          <Result />
        </ConvexProviderWithClerk>
      </ClerkProvider>
    ),
    document.body,
  );
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(document.body.textContent, "Verifying");
  assert.equal(authCalls.length, 1);
  const [fetchToken, confirm] = authCalls[0]!;
  assert.equal(await initialToken, "offline-token");
  assert.equal(await fetchToken({ forceRefreshToken: true }), "offline-token");
  assert.deepEqual(tokenCalls, [
    { template: "convex", skipCache: false },
    { template: "convex", skipCache: true },
  ]);

  confirm?.(true);
  flush();
  assert.equal(document.body.textContent, "ReadyAuthenticated");
  dispose();
  assert.equal(listeners.size, 0);
  assert.equal(authCalls.length, 2);
  assert.equal(await authCalls[1]![0]({ forceRefreshToken: false }), null);
  assert.ok(
    !warnings.mock.calls.some(args =>
      args.some(value => String(value).includes("STRICT_READ_UNTRACKED")),
    ),
  );
});
