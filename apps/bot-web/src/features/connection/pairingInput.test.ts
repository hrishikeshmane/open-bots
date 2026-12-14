import { redeemPairingTicket } from "@open-bots/bot-kit/control";
import { describe, expect, it } from "vite-plus/test";

import { loopbackUrl, redeemLinkControl } from "../../connection/control";
import { parsePairingInput } from "./pairingInput";

describe("parsePairingInput", () => {
  it("takes our pairing link and splits off the launcher's control token", () => {
    const parsed = parsePairingInput(
      "http://127.0.0.1:5177/pair?host=http%3A%2F%2F127.0.0.1%3A4773&control=http%3A%2F%2F127.0.0.1%3A4779#token=KA4TZEYL23NP&controlToken=s3cret",
      "",
    );
    expect(parsed.kind).toBe("link");
    if (parsed.kind !== "link") return;
    expect(parsed.host).toBe("http://127.0.0.1:4773");
    expect(parsed.control).toEqual({ url: "http://127.0.0.1:4779", token: "s3cret" });
    expect(parsed.pairingUrl).toContain("token=KA4TZEYL23NP");
    expect(parsed.pairingUrl).not.toContain("s3cret");
    expect(parsed.pairingUrl).not.toContain("controlToken");
  });

  it("takes the launcher's one-time ticket (what its links carry now) and strips it", () => {
    const parsed = parsePairingInput(
      "http://127.0.0.1:5177/pair?host=http%3A%2F%2F127.0.0.1%3A4773&control=http%3A%2F%2F127.0.0.1%3A4779#token=KA4TZEYL23NP&controlTicket=obt_ticket1",
      "",
    );
    expect(parsed.kind === "link" && parsed.control).toEqual({ url: "http://127.0.0.1:4779", ticket: "obt_ticket1" });
    expect(parsed.kind === "link" && parsed.pairingUrl).not.toContain("obt_ticket1");
    expect(parsed.kind === "link" && parsed.pairingUrl).not.toContain("controlTicket");
    expect(parsed.kind === "link" && parsed.pairingUrl).toContain("token=KA4TZEYL23NP");
  });

  it("swaps a ticket for the token once, and says to open a fresh link when it is refused", async () => {
    const calls: Array<[string, string]> = [];
    const redeem = async (url: string, ticket: string) => {
      calls.push([url, ticket]);
      return ticket === "obt_good" ? ({ ok: true, token: "master" } as const) : ({ ok: false, status: 410, error: "x", code: ticket === "obt_used" ? "ticket_used" : "ticket_expired" } as const);
    };
    expect(await redeemLinkControl({ url: "http://127.0.0.1:4779", ticket: "obt_good" }, "openbots open", redeem)).toEqual({ ok: true, control: { url: "http://127.0.0.1:4779", token: "master" } });
    expect(calls).toEqual([["http://127.0.0.1:4779", "obt_good"]]);
    const used = await redeemLinkControl({ url: "http://127.0.0.1:4779", ticket: "obt_used" }, "openbots open", redeem);
    expect(used).toEqual({ ok: false, error: expect.stringMatching(/already used.*openbots open/) });
    const expired = await redeemLinkControl({ url: "http://127.0.0.1:4779", ticket: "obt_old" }, "openbots open", redeem);
    expect(expired).toEqual({ ok: false, error: expect.stringMatching(/expired.*openbots open/) });
    // An older link's token needs no swap.
    expect(await redeemLinkControl({ url: "http://127.0.0.1:4779", token: "t" }, "openbots open", redeem)).toEqual({ ok: true, control: { url: "http://127.0.0.1:4779", token: "t" } });
    expect(calls).toHaveLength(3);
  });

  it("says OpenBots didn't answer when nothing does, without the browser's own words or a new link (qa-4 words)", async () => {
    const down: typeof redeemPairingTicket = (url, ticket) =>
      redeemPairingTicket(url, ticket, async () => {
        throw new TypeError("Failed to fetch");
      });
    const result = await redeemLinkControl({ url: "http://127.0.0.1:4779", ticket: "obt_x" }, "openbots pair", down);
    expect(result).toEqual({ ok: false, error: "OpenBots didn't answer. Check that it's running on your computer, then try again." });
  });

  it("takes the control token from the query too, and strips it there", () => {
    const parsed = parsePairingInput("http://127.0.0.1:5177/pair?host=http%3A%2F%2F127.0.0.1%3A4773&control=http%3A%2F%2F127.0.0.1%3A4779&controlToken=q5ecret#token=ABCDEF1", "");
    expect(parsed.kind === "link" && parsed.control).toEqual({ url: "http://127.0.0.1:4779", token: "q5ecret" });
    expect(parsed.kind === "link" && parsed.pairingUrl).not.toContain("q5ecret");
  });

  it("takes T3's own link (token in the fragment or the query) without a control API", () => {
    const fragment = parsePairingInput("  http://127.0.0.1:4773/pair#token=ABCDEF123  ", "");
    expect(fragment).toMatchObject({ kind: "link", host: "http://127.0.0.1:4773", control: null });
    expect(parsePairingInput("http://127.0.0.1:4773/pair?token=ABCDEF123", "")).toMatchObject({ kind: "link" });
  });

  it("never keeps a control URL that is not loopback", () => {
    const parsed = parsePairingInput("http://127.0.0.1:5177/pair?host=http%3A%2F%2F127.0.0.1%3A4773&control=http%3A%2F%2Fevil.example%3A4779#token=ABCDEF&controlToken=t", "");
    expect(parsed.kind === "link" && parsed.control).toBeNull();
    expect(loopbackUrl("https://localhost:4779/x")).toBe("https://localhost:4779");
    expect(loopbackUrl("ftp://127.0.0.1")).toBeNull();
  });

  it("takes a bare code with the server URL field", () => {
    expect(parsePairingInput("KA4TZEYL23NP", "127.0.0.1:4773/")).toEqual({ kind: "code", host: "http://127.0.0.1:4773", code: "KA4TZEYL23NP" });
    expect(parsePairingInput("KA4TZEYL23NP", "  ")).toMatchObject({ kind: "invalid" });
  });

  it("explains what is wrong", () => {
    expect(parsePairingInput("", "x")).toEqual({ kind: "empty" });
    expect(parsePairingInput("http://127.0.0.1:4773/pair", "")).toMatchObject({ kind: "invalid", error: expect.stringContaining("missing its #token=… part") });
    expect(parsePairingInput("not a code!", "http://127.0.0.1:4773")).toMatchObject({ kind: "invalid" });
  });
});
