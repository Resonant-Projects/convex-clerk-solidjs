/**
 * Return `candidate` only when it is a same-origin, app-relative path
 * (`/dashboard?tab=1`); otherwise return `fallback`. Blocks open redirects via
 * absolute URLs (`https://evil.example`), protocol-relative URLs
 * (`//evil.example`), backslash variants (`/\evil.example`), and other schemes
 * (`javascript:`), since a post-auth redirect target usually comes from the
 * query string.
 *
 * @param candidate - The requested redirect target, e.g. a `redirectTo` param
 * @param fallback - The path to use when `candidate` is missing or unsafe
 * @returns A safe app-relative path
 */
export function toSafeRedirectPath(
  candidate: string | null | undefined,
  fallback: string,
): string {
  if (!candidate) return fallback;
  // Reject control characters and whitespace that browsers strip or normalize.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional control-character check
  if (/[\u0000-\u001f\u007f\s]/.test(candidate)) return fallback;
  if (!candidate.startsWith('/')) return fallback;
  if (candidate.startsWith('//') || candidate.startsWith('/\\')) {
    return fallback;
  }
  return candidate;
}

/**
 * Extract the pathname portion of an app-relative path (stripping query and fragment).
 */
export function extractPathname(path: string): string {
  const hashStart = path.indexOf('#');
  const withoutHash = hashStart >= 0 ? path.slice(0, hashStart) : path;
  const queryStart = withoutHash.indexOf('?');
  const raw = queryStart >= 0 ? withoutHash.slice(0, queryStart) : withoutHash;
  if (raw.length <= 1) return raw;
  const trimmed = raw.replace(/\/+$/, '');
  return trimmed.length > 0 ? trimmed : '/';
}

/**
 * Append a `redirectTo` query parameter before any URL fragment (`#hash`) while
 * preserving existing query parameters.
 */
export function appendRedirectParam(target: string, returnTo: string): string {
  const hashStart = target.indexOf('#');
  const base = hashStart >= 0 ? target.slice(0, hashStart) : target;
  const hash = hashStart >= 0 ? target.slice(hashStart) : '';
  const separator = base.includes('?') ? '&' : '?';
  return `${base}${separator}redirectTo=${encodeURIComponent(returnTo)}${hash}`;
}
