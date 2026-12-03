import type { FunctionArgs, FunctionReturnType } from 'convex/server';
import { useConvexClient } from './context.js';
import type { AnyActionReference, FunctionCallArgs } from './types.js';

/**
 * Create an action caller bound to the current Convex client.
 *
 * @param action - A Convex action function reference
 * @returns An async function invoking the action with typed arguments
 */
export function createAction<Action extends AnyActionReference>(
  action: Action,
): (
  ...args: FunctionCallArgs<Action>
) => Promise<Awaited<FunctionReturnType<Action>>> {
  const convex = useConvexClient();

  return async (...args: FunctionCallArgs<Action>) => {
    const fullArgs = (args[0] ?? {}) as FunctionArgs<Action>;
    return await convex.action(action, fullArgs);
  };
}
