import { test } from "bun:test";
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
import { render } from "solid-js/web";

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
