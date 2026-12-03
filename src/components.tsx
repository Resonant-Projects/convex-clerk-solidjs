import { Show } from 'solid-js';
import type { ParentComponent } from 'solid-js';
import { useConvexAuth } from './context.js';

/**
 * Render children only when the Convex backend has confirmed authentication.
 *
 * @param props - Component props containing `children`
 * @returns Conditionally rendered JSX element
 */
export const Authenticated: ParentComponent = props => {
  const auth = useConvexAuth();
  return <Show when={auth.isAuthenticated}>{props.children}</Show>;
};

/**
 * Render children only when the user is unauthenticated and Backend Auth State
 * is no longer loading.
 *
 * @param props - Component props containing `children`
 * @returns Conditionally rendered JSX element
 */
export const Unauthenticated: ParentComponent = props => {
  const auth = useConvexAuth();
  return (
    <Show when={!auth.isLoading && !auth.isAuthenticated}>
      {props.children}
    </Show>
  );
};

/**
 * Render children only while Backend Auth State is still loading or verifying.
 *
 * @param props - Component props containing `children`
 * @returns Conditionally rendered JSX element
 */
export const AuthLoading: ParentComponent = props => {
  const auth = useConvexAuth();
  return <Show when={auth.isLoading}>{props.children}</Show>;
};
