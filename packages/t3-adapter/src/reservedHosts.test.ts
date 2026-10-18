import { resolveRemotePairingTarget } from "@t3tools/shared/remote";
import { describe, expect, it } from "vite-plus/test";

import { pairingRefusal, pairingTargetAddresses, reservedServerReason } from "./reservedHosts.ts";

const FQDN = "my-laptop.corp.example.com";

describe("reservedServerReason", () => {
  it("refuses ports 3773 and 3774 on any host, in every spelling", () => {
    for (const address of [
      "127.0.0.1:3773",
      "http://localhost:3774",
      "http://[::1]:3773/",
      "127.0.0.2:3773",
      "0.0.0.0:3774",
      "http://[::ffff:127.0.0.1]:3773",
      "[::ffff:7f00:1]:3774",
      "http://[0:0:0:0:0:ffff:127.0.0.1]:3773",
      // Hostname spellings a loopback check misses (review round 1).
      "http://localhost.localdomain:3773",
      "http://localhost4:3773",
      "http://localhost.:3774",
      "http://t3.localhost:3773",
      `http://${FQDN}:3773`,
      `https://${FQDN}:3774/`,
      "http://10.0.0.5:3773",
      "ws://127.0.0.1:3773",
      "  http://127.0.0.1:03773  ",
      "HTTP://LOCALHOST:3773",
    ]) {
      expect(reservedServerReason(address), address).not.toBeNull();
    }
  });

  it("allows other ports, default ports and unparseable input", () => {
    for (const address of ["http://127.0.0.1:4773", "localhost:4774", "https://box.tailnet.ts.net", `http://${FQDN}:4773`, "http://127.0.0.1:37730", "", null, "::::"]) {
      expect(reservedServerReason(address), String(address)).toBeNull();
    }
  });
});

describe("pairingTargetAddresses / pairingRefusal", () => {
  const link = (host: string | null, origin = "http://127.0.0.1:5174") =>
    `${origin}/pair${host === null ? "" : `?host=${encodeURIComponent(host)}`}#token=ABCDEF`;

  it("lists the ?host= target and the link's origin", () => {
    expect(pairingTargetAddresses({ pairingUrl: link("http://127.0.0.1:4773") })).toEqual(["http://127.0.0.1:4773", "http://127.0.0.1:5174"]);
    expect(pairingTargetAddresses({ pairingUrl: "http://127.0.0.1:3774/pair#token=X" })).toEqual(["http://127.0.0.1:3774"]);
    expect(pairingTargetAddresses({ host: " 127.0.0.1:4773 " })).toEqual(["127.0.0.1:4773"]);
    expect(pairingTargetAddresses({ host: "  " })).toEqual([]);
  });

  it("refuses ?host= pointing at a reserved port under any hostname", () => {
    for (const host of ["http://localhost.localdomain:3773", "http://localhost4:3774", "http://localhost.:3773", "http://t3.localhost:3773", `http://${FQDN}:3773`, "  http://127.0.0.1:3773  "]) {
      expect(pairingRefusal({ pairingUrl: link(host) }), host).not.toBeNull();
    }
  });

  it("refuses an empty ?host=, which T3 trims and replaces with the link's origin", () => {
    for (const host of ["", "   "]) {
      const pairingUrl = link(host, "http://127.0.0.1:3773");
      // T3 itself would connect to the link's origin here.
      expect(resolveRemotePairingTarget({ pairingUrl }).httpBaseUrl).toBe("http://127.0.0.1:3773/");
      expect(pairingRefusal({ pairingUrl }), JSON.stringify(host)).not.toBeNull();
    }
    expect(pairingRefusal({ pairingUrl: link(null, `http://${FQDN}:3774`) })).not.toBeNull();
  });

  it("agrees with T3's resolver on where a pairing goes", () => {
    for (const pairingUrl of [link("http://127.0.0.1:4773"), link(""), link("  http://box.ts.net  "), "http://127.0.0.1:4773/pair#token=X"]) {
      const target = new URL(resolveRemotePairingTarget({ pairingUrl }).httpBaseUrl).origin;
      expect(pairingTargetAddresses({ pairingUrl }).map((address) => new URL(/:\/\//.test(address) ? address : `http://${address}`).origin), pairingUrl).toContain(target);
    }
  });

  it("refuses host + code on a reserved port and allows the isolated server", () => {
    expect(pairingRefusal({ host: `${FQDN}:3773` })).not.toBeNull();
    expect(pairingRefusal({ host: "http://127.0.0.1:4773" })).toBeNull();
    expect(pairingRefusal({ pairingUrl: link("http://127.0.0.1:4773") })).toBeNull();
  });
});
