import { describe, expect, it } from "vite-plus/test";

import { loopbackOrigin, parsePairingLink } from "./pairingLink.ts";

const COMPUTER =
  "http://127.0.0.1:5174/pair?host=http%3A%2F%2F127.0.0.1%3A4773&control=http%3A%2F%2F127.0.0.1%3A4779#token=PAIRCODE123&controlTicket=obt_abc";

describe("parsePairingLink", () => {
  it("reads the computer's own link: the server pairing without any launcher parameter, the loopback launcher and its ticket", () => {
    const link = parsePairingLink(`  ${COMPUTER}\n`);
    expect(link.kind).toBe("computer");
    if (link.kind !== "computer") return;
    expect(link.control).toEqual({ url: "http://127.0.0.1:4779", ticket: "obt_abc" });
    const server = new URL(link.serverPairingUrl);
    expect(server.searchParams.get("host")).toBe("http://127.0.0.1:4773");
    expect(server.searchParams.has("control")).toBe(false);
    expect(server.hash).toBe("#token=PAIRCODE123");
  });

  it("refuses a launcher that isn't loopback (a link can't point the app at another launcher)", () => {
    const link = parsePairingLink(COMPUTER.replace("control=http%3A%2F%2F127.0.0.1%3A4779", "control=https%3A%2F%2Fevil.example"));
    expect(link.kind).toBe("computer");
    if (link.kind === "computer") expect(link.control).toBeNull();
    expect(loopbackOrigin("http://localhost:4779/x")).toBe("http://localhost:4779");
    expect(loopbackOrigin("http://10.0.0.2:4779")).toBeNull();
    expect(loopbackOrigin("file:///etc")).toBeNull();
  });

  it("keeps an older link's token for the launcher", () => {
    const link = parsePairingLink(COMPUTER.replace("controlTicket=obt_abc", "controlToken=tok"));
    expect(link.kind === "computer" && link.control).toEqual({ url: "http://127.0.0.1:4779", token: "tok" });
  });

  it("reads a phone link's claim code, any case and spacing, https only", () => {
    expect(parsePairingLink("https://box.tail1234.ts.net/pair/phone#code=abcd-efgh-jkmn")).toEqual({ kind: "phone", origin: "https://box.tail1234.ts.net", code: "ABCD-EFGH-JKMN" });
    expect(parsePairingLink("http://box.tail1234.ts.net/pair/phone#code=ABCDEFGHJKMN").kind).toBe("invalid");
    expect(parsePairingLink("https://box.tail1234.ts.net/pair/phone#code=short").kind).toBe("invalid");
  });

  it("unwraps the app's own deep link", () => {
    const wrapped = `openbots://pair?link=${encodeURIComponent("https://box.tail1234.ts.net/pair/phone#code=ABCD-EFGH-JKMN")}`;
    expect(parsePairingLink(wrapped).kind).toBe("phone");
    expect(parsePairingLink("openbots://pair").kind).toBe("invalid");
  });

  it("says why anything else is no pairing link", () => {
    for (const text of ["", "hello", "ftp://x/pair#token=1", "http://127.0.0.1:5174/pair?host=x"]) {
      const link = parsePairingLink(text);
      expect(link.kind, text).toBe("invalid");
      if (link.kind === "invalid") expect(link.reason.length).toBeGreaterThan(10);
    }
  });
});
