import { test } from "bun:test";
import assert from "node:assert/strict";
import {
  ConvexProvider,
  Unauthenticated,
  useConvexClient,
} from "@resonant-projects/convex-solidjs";
import { toSafeRedirectPath } from "@resonant-projects/convex-solidjs/guards/core";
import { ConvexClient } from "convex/browser";
import { render } from "@solidjs/web";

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

test("renders native query loading, success and error under Solid boundaries", async () => {
  const { createQuery } = await import("@resonant-projects/convex-solidjs");
  const { Errored, Loading, createSignal } = await import("solid-js");
  const { makeFunctionReference } = await import("convex/server");
  const client = new ConvexClient("https://example.invalid", {
    disabled: true,
  });
  Object.defineProperty(client, "disabled", { value: false });
  let update!: (value: string | null) => void;
  let fail!: (error: Error) => void;
  let unsubscribed = 0;
  Object.defineProperty(client, "onUpdate", {
    value: (
      _query: unknown,
      _args: unknown,
      onUpdate: typeof update,
      onError: typeof fail,
    ) => {
      update = onUpdate;
      fail = onError;
      return Object.assign(
        () => {
          unsubscribed += 1;
        },
        { getCurrentValue: () => undefined },
      );
    },
  });

  const [id, setId] = createSignal("first");
  const items = makeFunctionReference<"query", { id: string }, string | null>(
    "items:current",
  );
  function Result() {
    const item = createQuery(items, () => ({ id: id() }));
    return <span>{item() ?? "Missing item"}</span>;
  }

  const dispose = render(
    () => (
      <ConvexProvider client={client}>
        <Errored fallback={error => <p>{String(error())}</p>}>
          <Loading fallback={<p>Loading item</p>} on={id()}>
            <Result />
          </Loading>
        </Errored>
      </ConvexProvider>
    ),
    document.body,
  );
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(document.body.textContent, "Loading item");
  update(null);
  await settle();
  assert.equal(document.body.textContent, "Missing item");
  update("Current item");
  await settle();
  assert.equal(document.body.textContent, "Current item");
  const staleUpdate = update;
  setId("second");
  await settle();
  assert.equal(unsubscribed, 1);
  assert.equal(document.body.textContent, "Loading item");
  staleUpdate("Superseded item");
  await settle();
  assert.equal(document.body.textContent, "Loading item");
  fail(new Error("Query denied"));
  await settle();
  assert.equal(document.body.textContent, "Error: Query denied");
  dispose();
  assert.equal(unsubscribed, 2);
});
