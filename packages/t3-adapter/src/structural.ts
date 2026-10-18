/**
 * Structural sharing for our plain view types (no T3 imports, so scripts can load it).
 *
 * `shareStructure(previous, next)` returns `next`, except that every part equal to the same part
 * of `previous` is `previous`'s object: an update that changes one streaming item keeps every
 * other array and object identical, so memoized readers skip it, and a fully equal update returns
 * `previous` itself (an atom then notifies nobody).
 */

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/** Plain arrays and objects are compared by content; anything else by identity (`Object.is`). */
export function shareStructure<T>(previous: unknown, next: T): T {
  if (Object.is(previous, next)) return next;
  if (Array.isArray(previous) && Array.isArray(next)) {
    let same = previous.length === next.length;
    const out = next.map((value, index) => {
      const shared = shareStructure(previous[index], value);
      if (shared !== previous[index]) same = false;
      return shared;
    });
    return (same ? previous : out) as T;
  }
  if (isPlainObject(previous) && isPlainObject(next)) {
    const keys = Object.keys(next);
    let same = keys.length === Object.keys(previous).length;
    const out: Record<string, unknown> = {};
    for (const key of keys) {
      const shared = shareStructure(previous[key], next[key]);
      if (shared !== previous[key] || !(key in previous)) same = false;
      out[key] = shared;
    }
    return (same ? previous : out) as T;
  }
  return next;
}
