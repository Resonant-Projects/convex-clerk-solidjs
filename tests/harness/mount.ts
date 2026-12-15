import type { JSX } from '@solidjs/web';
import { createRenderEffect, flatten, flush } from 'solid-js';

/** Observe a component tree in the current test root without a DOM. */
export function mount(render: () => JSX.Element): void {
  const tree = render();
  createRenderEffect(
    () => flatten(tree),
    () => {},
  );
  flush();
}
