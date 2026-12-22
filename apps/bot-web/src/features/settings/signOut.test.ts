import type { AccessClientView, SignedInNow } from "@open-bots/t3-adapter";
import { describe, expect, it } from "vite-plus/test";

import { oneLine, othersLine, signOutEveryOther, signOutOne, type SignedInServer } from "./signOut";

const client = (sessionId: string, fields: Partial<AccessClientView> = {}): AccessClientView => ({
  sessionId,
  name: "Chrome on Linux",
  described: "Chrome on Linux",
  ipAddress: null,
  kind: "desktop",
  current: false,
  connected: false,
  lastSeenAt: null,
  signedInAt: "2026-12-01T10:00:00.000Z",
  expiresAt: "2026-12-31T10:00:00.000Z",
  launcherDeviceId: null,
  launcherBrowserId: null,
  ...fields,
});
const link = (id: string, fields: Partial<SignedInNow["openLinks"][number]> = {}): SignedInNow["openLinks"][number] => ({ id, launcherDeviceId: null, launcherBrowserId: null, ...fields });
const me = client("me", { current: true });

/** A server that holds sessions and links; `stuck` ones refuse to end, `onRead(n)` runs before the n-th answer. */
function server(initial: { readonly clients: ReadonlyArray<AccessClientView>; readonly links?: SignedInNow["openLinks"] }, options: { readonly stuck?: ReadonlyArray<string>; readonly onRead?: (read: number) => void; readonly failRead?: number } = {}) {
  const state = { clients: [...initial.clients], links: [...(initial.links ?? [])], reads: 0, ended: [] as Array<string> };
  const end = (id: string) => {
    state.ended.push(id);
    if (options.stuck?.includes(id)) return Promise.resolve({ ok: false as const, error: "refused" });
    state.clients = state.clients.filter((one) => one.sessionId !== id);
    state.links = state.links.filter((one) => one.id !== id);
    return Promise.resolve({ ok: true as const, value: undefined });
  };
  const api: SignedInServer = {
    read: () => {
      state.reads += 1;
      options.onRead?.(state.reads);
      return Promise.resolve(options.failRead === state.reads ? { ok: false as const, error: "OpenBots didn't answer in time" } : { ok: true as const, value: { clients: [...state.clients], openLinks: [...state.links] } });
    },
    endSession: end,
    endLink: end,
  };
  return { api, state };
}

describe("Sign out others: said from the server's answer", () => {
  it("ends a browser the page's list had no session for, and says done only after an answer without it", async () => {
    const { api, state } = server({ clients: [me, client("lost", { connected: true }), client("phone", { launcherDeviceId: "dev_1" })] });
    const outcome = await signOutEveryOther(api);
    expect(outcome).toEqual({ kind: "done" });
    expect(state.clients.map((one) => one.sessionId)).toEqual(["me"]);
    expect(state.ended).not.toContain("me");
    expect(state.reads).toBe(2);
    expect(othersLine(outcome, null)).toBe("Every other device is signed out.");
  });

  it("a device that signs in between the two answers is ended too", async () => {
    const { api, state } = server({ clients: [me, client("old")], links: [link("l1")] }, { onRead: (read) => read === 2 && state.clients.push(client("late", { connected: true })) });
    expect(await signOutEveryOther(api)).toEqual({ kind: "done" });
    expect(state.ended).toEqual(["l1", "old", "late"]);
  });

  it("a session the server won't end is named, never called done", async () => {
    const { api } = server({ clients: [me, client("stays", { name: "Safari on iOS" }), client("a"), client("b")] }, { stuck: ["stays", "a", "b"] });
    const outcome = await signOutEveryOther(api);
    expect(outcome.kind).toBe("left");
    expect(othersLine(outcome, null)).toBe("Still signed in: Safari on iOS and 2 × Chrome on Linux. Press Sign out others again.");
  });

  it("an unused pairing link is ended; one that won't end is said", async () => {
    const { api } = server({ clients: [me], links: [link("l1")] });
    expect(await signOutEveryOther(api)).toEqual({ kind: "done" });
    const stuck = server({ clients: [me], links: [link("l1")] }, { stuck: ["l1"] });
    expect(othersLine(await signOutEveryOther(stuck.api), null)).toBe("A connection link nobody has used yet still works. Press Sign out others again.");
  });

  it("no answer, first or last, is never done", async () => {
    for (const failRead of [1, 2]) {
      const { api } = server({ clients: [me, client("lost")] }, { failRead });
      const outcome = await signOutEveryOther(api);
      expect(outcome.kind).toBe("unknown");
      expect(othersLine(outcome, null)).toBe("Your other devices may still be signed in: OpenBots didn't answer in time. Press Sign out others again.");
    }
  });

  it("stops asking when new devices keep turning up, and says so", async () => {
    let next = 0;
    const { api, state } = server({ clients: [me] }, { onRead: () => state.clients.push(client(`new-${(next += 1)}`)) });
    expect((await signOutEveryOther(api)).kind).toBe("left");
    expect(state.reads).toBe(4);
  });

  it("the launcher keeping their keys is said even when the server shows none left", () => {
    expect(othersLine({ kind: "done" }, "OpenBots didn't answer.")).toBe("Your other devices may still reach this computer: OpenBots didn't answer. Press Sign out others again.");
  });

  it("names a few of many", () => {
    const clients = ["A", "B", "C", "D", "E"].map((name) => client(name, { name }));
    expect(othersLine({ kind: "left", clients, links: 0 }, null)).toBe("Still signed in: A, B and 3 more. Press Sign out others again.");
  });
});

describe("one row's Sign out", () => {
  it("ends the row's session, the same browser's or phone's others and its unused link, and nobody else's", async () => {
    const all = [me, client("row"), client("other"), client("b", { launcherBrowserId: "brw_1" }), client("p1", { launcherDeviceId: "dev_1" }), client("p2", { launcherDeviceId: "dev_1" })];
    const links = [link("lb", { launcherBrowserId: "brw_1" }), link("lp", { launcherDeviceId: "dev_1" }), link("free")];
    const run = async (target: Parameters<typeof signOutOne>[1]) => {
      const { api, state } = server({ clients: all, links });
      expect(await signOutOne(api, target)).toEqual({ kind: "done" });
      return state.ended;
    };
    expect(await run({ sessionIds: ["row"], deviceId: null, browserId: null })).toEqual(["row"]);
    // Rows drawn before the server's list came: no session, only whose they are.
    expect(await run({ sessionIds: [], deviceId: null, browserId: "brw_1" })).toEqual(["lb", "b"]);
    expect(await run({ sessionIds: [], deviceId: "dev_1", browserId: null })).toEqual(["lp", "p1", "p2"]);
  });

  it("never ends this browser, whatever the row says", async () => {
    const { api, state } = server({ clients: [client("me", { current: true, launcherBrowserId: "brw_me" })] });
    await signOutOne(api, { sessionIds: ["me"], deviceId: null, browserId: "brw_me" });
    expect(state.ended).toEqual([]);
  });

  it("says what is true of it", () => {
    expect(oneLine("Dana's iPhone", { kind: "done" }, null)).toBe("Dana's iPhone is signed out.");
    expect(oneLine("Dana's iPhone", { kind: "left", clients: [client("x")], links: 0 }, null)).toBe("Dana's iPhone is still signed in. Press Sign out again.");
    expect(oneLine("Dana's iPhone", { kind: "left", clients: [], links: 1 }, null)).toBe("Dana's iPhone is signed out, but a connection link made for it still works. Press Sign out again.");
    expect(oneLine("Dana's iPhone", { kind: "unknown", error: "no answer" }, null)).toBe("Dana's iPhone may still be signed in: no answer. Press Sign out again.");
    expect(oneLine("Dana's iPhone", { kind: "done" }, "no answer")).toBe("Dana's iPhone may still reach this computer: no answer. Press Sign out again.");
  });
});
