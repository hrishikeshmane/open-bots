import { EMPTY_CONNECTION_CATALOG_DOCUMENT } from "@t3tools/client-runtime/platform";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vite-plus/test";

import { resolveVersionSkew, stripPairingSecretsFromUrl } from "./servers.ts";
import { CONNECTION_CATALOG_KEY, makeCatalogStore, memoryStorage, savedServers } from "./storage.ts";

describe("resolveVersionSkew", () => {
  const pinned = "0.0.46-nightly.20261012.3021";

  it("is silent when versions match", () => {
    expect(resolveVersionSkew(pinned, pinned)).toBeNull();
    expect(resolveVersionSkew(`v${pinned}`, pinned)).toBeNull();
    expect(resolveVersionSkew(null, pinned)).toBeNull();
  });

  it("orders nightlies by date and run", () => {
    expect(resolveVersionSkew("0.0.46-nightly.20261010.2908", pinned)?.kind).toBe("server-older");
    expect(resolveVersionSkew("0.0.46-nightly.20261013.3080", pinned)?.kind).toBe("server-newer");
  });

  it("compares a stable server by its core version", () => {
    expect(resolveVersionSkew("0.0.45", pinned)?.kind).toBe("server-older");
    expect(resolveVersionSkew("0.0.47", pinned)?.kind).toBe("server-newer");
  });
});

describe("stripPairingSecretsFromUrl", () => {
  it("drops the T3 pairing token and the control token, keeps the rest", () => {
    const url = new URL(
      "http://127.0.0.1:5174/pair?host=http%3A%2F%2F127.0.0.1%3A4773&control=http%3A%2F%2F127.0.0.1%3A4779#token=ABC&controlToken=secret",
    );
    const stripped = stripPairingSecretsFromUrl(url).toString();
    expect(stripped).not.toContain("ABC");
    expect(stripped).not.toContain("secret");
    expect(stripped).toContain("host=");
    expect(stripped).toContain("control=");
  });

  it("drops the launcher's one-time ticket too", () => {
    const url = new URL("http://127.0.0.1:5174/pair?host=h&control=http%3A%2F%2F127.0.0.1%3A4779#token=ABC&controlTicket=obt_tick");
    const stripped = stripPairingSecretsFromUrl(url).toString();
    expect(stripped).not.toContain("obt_tick");
    expect(stripped).not.toContain("ABC");
    expect(stripped).toContain("control=");
  });
});

describe("catalog store", () => {
  it("persists the connection catalog as JSON", async () => {
    const storage = memoryStorage();
    const program = Effect.gen(function* () {
      const store = yield* makeCatalogStore(storage);
      expect(yield* store.read).toEqual(EMPTY_CONNECTION_CATALOG_DOCUMENT);
      yield* store.update((document) => ({ ...document, disabledEnvironmentIds: [] }));
      const reread = yield* makeCatalogStore(storage);
      return yield* reread.read;
    });
    const document = await Effect.runPromise(program);
    expect(document.targets).toEqual([]);
    expect(storage.getItem(CONNECTION_CATALOG_KEY)).toContain("targets");
  });

  it("names the saved servers in use to whoever asks before it is loaded", () => {
    const storage = memoryStorage();
    expect(savedServers(storage)).toEqual([]);
    const profile = (environmentId: string, port: number) => ({ _tag: "BearerConnectionProfile", connectionId: environmentId, environmentId, label: "x", httpBaseUrl: `http://127.0.0.1:${port}/`, wsBaseUrl: `ws://127.0.0.1:${port}/` });
    storage.setItem(CONNECTION_CATALOG_KEY, JSON.stringify({ schemaVersion: 1, profiles: [profile("a", 4773), profile("off", 4774), { environmentId: "ssh" }, null], disabledEnvironmentIds: ["off"] }));
    expect(savedServers(storage)).toEqual([{ environmentId: "a", httpBaseUrl: "http://127.0.0.1:4773/" }]);
    storage.setItem(CONNECTION_CATALOG_KEY, "{not json");
    expect(savedServers(storage)).toEqual([]);
  });

  it("discards a corrupt catalog instead of failing", async () => {
    const storage = memoryStorage();
    storage.setItem(CONNECTION_CATALOG_KEY, "{not json");
    const document = await Effect.runPromise(Effect.flatMap(makeCatalogStore(storage), (store) => store.read));
    expect(document).toEqual(EMPTY_CONNECTION_CATALOG_DOCUMENT);
  });
});
