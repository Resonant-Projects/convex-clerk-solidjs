import { type Value, convexToJson } from 'convex/values';

export function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

export function errorSpecKey(error: Error): string {
  return `error:${error.name}:${error.message}`;
}

export type SerializedKeyResult =
  | { ok: true; key: string }
  | { ok: false; error: Error };

export function serializeConvexKey(
  args: Record<string, unknown>,
  extra?: Record<string, unknown>,
): SerializedKeyResult {
  try {
    const serializedArgs = convexToJson(args as Value);
    const payload = extra ? { ...extra, args: serializedArgs } : serializedArgs;
    return { ok: true, key: `ready:${JSON.stringify(payload)}` };
  } catch (err) {
    return { ok: false, error: toError(err) };
  }
}
