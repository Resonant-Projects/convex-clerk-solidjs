import { test } from "bun:test";
import assert from "node:assert/strict";
import {
  ConvexProvider,
  Unauthenticated,
  useConvexClient,
} from "@resonant-projects/convex-solidjs";
import { toSafeRedirectPath } from "@resonant-projects/convex-solidjs/guards/core";
import { ConvexClient } from "convex/browser";
import { render } from "solid-js/web";

test("renders packed core exports", async () => {
  for (const optional of [
    "@resonant-projects/clerk-solidjs",
    "@workos-inc/authkit-js",
    "@solidjs/router",
  ]) {
    assert.throws(() => import.meta.resolve(optional));
  }

  const entry = import.meta.resolve("@resonant-projects/convex-solidjs");
  assert.ok(entry.endsWith(`/index.${process.env.PACKED_ENTRY_EXTENSION}`));
  assert.equal(toSafeRedirectPath("/tasks", "/"), "/tasks");
  assert.equal(toSafeRedirectPath("//other.example", "/"), "/");

  const client = new ConvexClient("https://example.invalid", {
    disabled: true,
  });
  function Child() {
    assert.equal(useConvexClient(), client);
    return <Unauthenticated>core rendered</Unauthenticated>;
  }
  const dispose = render(
    () => (
      <ConvexProvider client={client}>
        <Child />
      </ConvexProvider>
    ),
    document.body,
  );
  assert.equal(document.body.textContent, "core rendered");
  dispose();
  await client.close();
});
