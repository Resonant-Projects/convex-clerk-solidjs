import type { FunctionArgs, FunctionReturnType } from 'convex/server';
import { useConvexClient } from './context.js';
import type { AnyMutationReference, FunctionCallArgs } from './types.js';

/**
 * Create a mutation caller bound to the current Convex client.
 *
 * @param mutation - A Convex mutation function reference
 * @returns An async function invoking the mutation with typed arguments
 */
export function createMutation<Mutation extends AnyMutationReference>(
  mutation: Mutation,
): (
  ...args: FunctionCallArgs<Mutation>
) => Promise<Awaited<FunctionReturnType<Mutation>>> {
  const convex = useConvexClient();

  return async (...args: FunctionCallArgs<Mutation>) => {
    const fullArgs = (args[0] ?? {}) as FunctionArgs<Mutation>;
    return await convex.mutation(mutation, fullArgs);
  };
}
