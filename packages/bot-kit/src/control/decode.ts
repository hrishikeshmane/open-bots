/**
 * Guards for the launcher's JSON answers: each route's answer is checked against the type its
 * callers see before it reaches them (`Transport.decoded`). A launcher one version off (the phone,
 * a second computer, a window left open across an update) or anything else answering on the port
 * then reads as one plain refusal at the boundary, never as a shape the UI trips over later.
 *
 * `shape<T>()` takes a guard for every field of `T` (the compiler names a missing one): a required
 * field must be there with the right type, an `optional(…)` one absent, null where its type allows,
 * or of the right type. Fields `T` does not name pass through unread.
 */

/** A check that `value` has the type `A`. */
export type Guard<A> = (value: unknown) => value is A;

/** An optional field's guard: absent passes, present must pass `guard`. */
export interface Optional<A> {
  readonly optional: Guard<A>;
}

export const unknown: Guard<unknown> = (_value): _value is unknown => true;
export const str: Guard<string> = (value): value is string => typeof value === "string";
/** A finite number (JSON has no NaN or Infinity). */
export const num: Guard<number> = (value): value is number => typeof value === "number" && Number.isFinite(value);
export const int: Guard<number> = (value): value is number => typeof value === "number" && Number.isInteger(value);
export const bool: Guard<boolean> = (value): value is boolean => typeof value === "boolean";
export const nul: Guard<null> = (value): value is null => value === null;

/** One of these exact values (a status word, a `version: 1`, `ok: true`). */
export const literal =
  <const L extends ReadonlyArray<string | number | boolean>>(...values: L): Guard<L[number]> =>
  (value): value is L[number] =>
    values.includes(value as L[number]);

export const or =
  <A, B>(a: Guard<A>, b: Guard<B>): Guard<A | B> =>
  (value): value is A | B =>
    a(value) || b(value);

export const nullable = <A>(guard: Guard<A>): Guard<A | null> => or(guard, nul);

export const optional = <A>(guard: Guard<A>): Optional<A> => ({ optional: guard });

/** An array whose every entry passes `guard`. */
export const arrayOf =
  <A>(guard: Guard<A>): Guard<A[]> =>
  (value): value is A[] =>
    Array.isArray(value) && value.every((entry) => guard(entry));

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

/** A JSON object whose every value passes `guard` (keys are free). */
export const recordOf =
  <A>(guard: Guard<A>): Guard<Record<string, A>> =>
  (value): value is Record<string, A> =>
    isObject(value) && Object.values(value).every((entry) => guard(entry));

/** Any JSON object (a body the client hands on undecoded, e.g. a manifest). */
export const object: Guard<Readonly<Record<string, unknown>>> = isObject;

type RequiredKeys<T> = { [K in keyof T]-?: {} extends Pick<T, K> ? never : K }[keyof T];
type OptionalKeys<T> = { [K in keyof T]-?: {} extends Pick<T, K> ? K : never }[keyof T];

/** A guard for every field of `T`: required ones plain, optional ones wrapped in `optional(…)`. */
export type Fields<T> = { readonly [K in RequiredKeys<T>]-?: Guard<T[K]> } & { readonly [K in OptionalKeys<T>]-?: Optional<Exclude<T[K], undefined>> };

/** A JSON object with every field `T` names checked (call it as `shape<T>()({ … })`). */
export const shape =
  <T>() =>
  (fields: Fields<T>): Guard<T> => {
    const entries = Object.entries(fields as Record<string, Guard<unknown> | Optional<unknown>>);
    return (value): value is T => {
      if (!isObject(value)) return false;
      for (const [key, check] of entries) {
        const present = Object.hasOwn(value, key);
        if (typeof check === "function") {
          if (!present || !check(value[key])) return false;
        } else if (present && !check.optional(value[key])) return false;
      }
      return true;
    };
  };

/** `guard` as a decoder for `Transport.decoded`: the value itself, or null when it doesn't pass. */
export const decodeWith =
  <A>(guard: Guard<A>) =>
  (raw: unknown): A | null =>
    guard(raw) ? raw : null;

/** A download's bytes (a route answered with something other than JSON). */
export const bytes = decodeWith((value: unknown): value is Uint8Array => value instanceof Uint8Array);
