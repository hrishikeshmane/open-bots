/**
 * WebCrypto for the adapter under Hermes: `crypto.randomUUID` (command and message ids),
 * `getRandomValues` and `subtle.digest` (effect/Crypto in the adapter's runtime). T3 Code's mobile app
 * takes the same three from expo-crypto (apps/mobile/src/lib/uuid.ts); here they fill only what the
 * engine lacks.
 */
import * as ExpoCrypto from "expo-crypto";

type Digestable = ArrayBuffer | ArrayBufferView;

const target = globalThis as unknown as { crypto?: Record<string, unknown> };
const crypto: Record<string, unknown> = target.crypto ?? {};
if (target.crypto === undefined) Object.defineProperty(globalThis, "crypto", { value: crypto, configurable: true });

if (typeof crypto.getRandomValues !== "function") {
  crypto.getRandomValues = <T extends ArrayBufferView>(array: T): T => ExpoCrypto.getRandomValues(array as never) as T;
}
if (typeof crypto.randomUUID !== "function") crypto.randomUUID = () => ExpoCrypto.randomUUID();

const subtle = (crypto.subtle ?? {}) as Record<string, unknown>;
if (typeof subtle.digest !== "function") {
  const ALGORITHMS: Record<string, ExpoCrypto.CryptoDigestAlgorithm> = {
    "SHA-1": ExpoCrypto.CryptoDigestAlgorithm.SHA1,
    "SHA-256": ExpoCrypto.CryptoDigestAlgorithm.SHA256,
    "SHA-384": ExpoCrypto.CryptoDigestAlgorithm.SHA384,
    "SHA-512": ExpoCrypto.CryptoDigestAlgorithm.SHA512,
  };
  subtle.digest = (algorithm: string | { readonly name: string }, data: Digestable): Promise<ArrayBuffer> => {
    const name = (typeof algorithm === "string" ? algorithm : algorithm.name).toUpperCase();
    const chosen = ALGORITHMS[name];
    if (chosen === undefined) return Promise.reject(new Error(`digest: ${name} is not supported`));
    return ExpoCrypto.digest(chosen, data as never);
  };
  if (crypto.subtle === undefined) crypto.subtle = subtle;
}

/**
 * ES2023's copying array methods, which bot-kit and the adapter use and Hermes may lack
 * (`toSorted` crashed the Bots list). Each is filled only when missing, as the spec defines it.
 */
type Methods = Record<string, (this: Array<unknown>, ...args: Array<never>) => unknown>;
const arrays = Array.prototype as unknown as Methods;
const fill = (name: string, fn: Methods[string]) => {
  if (typeof arrays[name] !== "function") Object.defineProperty(Array.prototype, name, { value: fn, writable: true, configurable: true });
};
fill("toSorted", function (this: Array<unknown>, compare?: (a: unknown, b: unknown) => number) {
  return [...this].sort(compare);
} as never);
fill("toReversed", function () {
  return [...this].reverse();
});
fill("toSpliced", function (this: Array<unknown>, start: number, deleteCount?: number, ...items: Array<unknown>) {
  const copy = [...this];
  if (deleteCount === undefined) copy.splice(start);
  else copy.splice(start, deleteCount, ...items);
  return copy;
} as never);
fill("with", function (this: Array<unknown>, index: number, value: unknown) {
  const at = index < 0 ? this.length + index : index;
  if (at < 0 || at >= this.length) throw new RangeError("Invalid index");
  const copy = [...this];
  copy[at] = value;
  return copy;
} as never);
fill("findLast", function (this: Array<unknown>, predicate: (value: unknown, index: number, array: Array<unknown>) => boolean) {
  for (let index = this.length - 1; index >= 0; index -= 1) if (predicate(this[index], index, this)) return this[index];
  return undefined;
} as never);
fill("findLastIndex", function (this: Array<unknown>, predicate: (value: unknown, index: number, array: Array<unknown>) => boolean) {
  for (let index = this.length - 1; index >= 0; index -= 1) if (predicate(this[index], index, this)) return index;
  return -1;
} as never);
