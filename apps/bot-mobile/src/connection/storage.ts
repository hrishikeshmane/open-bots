/**
 * The adapter's synchronous key/value storage over the iOS Keychain / Android Keystore
 * (expo-secure-store), as T3 Code's mobile app keeps its connection catalog
 * (apps/mobile/src/connection/catalog-store.ts): saved servers and their bearer credentials, and
 * each host's launcher token. Keys are mapped onto the store's alphabet ([A-Za-z0-9._-]).
 */
import type { KeyValueStorage } from "@open-bots/t3-adapter";
import * as SecureStore from "expo-secure-store";

export const storeKey = (key: string): string => key.replace(/[^A-Za-z0-9._-]/g, "_");

/** Reads go through a cache so a remove (async in the store) is seen at once. */
export function secureStorage(store: Pick<typeof SecureStore, "getItem" | "setItem" | "deleteItemAsync"> = SecureStore): KeyValueStorage {
  const cache = new Map<string, string | null>();
  return {
    getItem(key) {
      const mapped = storeKey(key);
      if (cache.has(mapped)) return cache.get(mapped) ?? null;
      const value = store.getItem(mapped);
      cache.set(mapped, value);
      return value;
    },
    setItem(key, value) {
      const mapped = storeKey(key);
      store.setItem(mapped, value);
      cache.set(mapped, value);
    },
    removeItem(key) {
      const mapped = storeKey(key);
      cache.set(mapped, null);
      void store.deleteItemAsync(mapped);
    },
  };
}

export const appStorage: KeyValueStorage = secureStorage();
